import { type INestApplication } from "@nestjs/common";
import { dataGapList } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/**
 * The project's customer, set or changed after the project was created (plan B5): it is the party of the upstream
 * contract, the one the running bills go to, and it closes the contract_no_customer gap.
 */
describe("setting the project's customer", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let n = 0;

  const member = (projectId: string, email: string) =>
    db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = $2`,
      [projectId, email],
    );
  const newProject = async (body: Record<string, unknown> = {}) => {
    const id = (await admin.post("/api/v1/projects").send({ code: `CUS-${++n}`, name: `Customer ${n}`, vertical: "building", ...body }).expect(201)).body.id as string;
    await member(id, "pm@navkar.demo");
    await member(id, "site@navkar.demo");
    return id;
  };
  const rules = async (projectId: string) => dataGapList.parse((await admin.get(`/api/v1/projects/${projectId}/gaps`).expect(200)).body).gaps.map((g) => g.rule);
  const contractParty = async (projectId: string) =>
    (await db.query(`select party_id from contracts where project_id = $1 and direction = 'upstream'`, [projectId])).rows.map((r) => r.party_id as string | null);
  const customerParty = async (name: string) =>
    (
      await db.query(
        `insert into parties (tenant_id, name, roles) select m.tenant_id, $1, '{customer}' from memberships m join identities i on i.id = m.identity_id where i.email = 'admin@navkar.demo' returning id`,
        [name],
      )
    ).rows[0].id as string;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("sets an existing customer on the upstream contract and the project, audited, and the customer gap closes", async () => {
    const id = await newProject();
    expect(await rules(id)).toContain("contract_no_customer");
    const party = await customerParty("Brigade Estates");

    const res = await pm.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: party }).expect(200);
    expect(res.body).toEqual({ customerPartyId: party, customerName: "Brigade Estates" });
    expect(await contractParty(id)).toEqual([party]);
    expect((await admin.get(`/api/v1/projects/${id}`).expect(200)).body.customerPartyId).toBe(party);
    expect(await rules(id)).not.toContain("contract_no_customer");
    const audit = (await db.query(`select action, entity_type, before, after from audit_log where entity_id = $1 and action = 'set_customer'`, [id])).rows;
    expect(audit).toEqual([{ action: "set_customer", entity_type: "project", before: { customerPartyId: null }, after: { customerPartyId: party } }]);
  });

  it("adds a new customer by name", async () => {
    const id = await newProject();
    const res = await admin.put(`/api/v1/projects/${id}/customer`).send({ newCustomerName: "  Prestige Group " }).expect(200);
    expect(res.body.customerName).toBe("Prestige Group");
    const party = (await db.query(`select name, roles from parties where id = $1`, [res.body.customerPartyId])).rows[0];
    expect(party).toEqual({ name: "Prestige Group", roles: ["customer"] });
    expect(await contractParty(id)).toEqual([res.body.customerPartyId]);
  });

  it("changes the customer while no bill has gone to the old one, and refuses once one has", async () => {
    const id = await newProject({ newCustomerName: "First customer" });
    const second = await customerParty("Second customer");
    await admin.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: second }).expect(200);
    expect(await contractParty(id)).toEqual([second]);

    await db.query(
      `insert into running_bills (tenant_id, project_id, contract_id, number, bill_date, measured_up_to, status, terms)
       select tenant_id, project_id, id, 1, '2026-11-30', '2026-11-30', 'claimed', payment_terms from contracts where project_id = $1 and direction = 'upstream'`,
      [id],
    );
    const third = await customerParty("Third customer");
    const refused = await admin.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: third }).expect(409);
    expect(refused.body.message).toBe("Running bills already went to Second customer, so the customer cannot change.");
    expect(await contractParty(id)).toEqual([second]);
    // Setting the same customer again is no change, so it is allowed.
    await admin.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: second }).expect(200);
  });

  it("refuses a role without project edit, a party of another company, and a body naming no customer", async () => {
    const id = await newProject();
    const party = await customerParty("Allowed customer");
    await site.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: party }).expect(403);
    await other.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: party }).expect(404);
    const foreign = (await db.query(`select p.id from parties p join tenants t on t.id = p.tenant_id where t.code <> 'navkar' limit 1`)).rows[0]?.id as string | undefined;
    if (foreign) await admin.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: foreign }).expect(404);
    await admin.put(`/api/v1/projects/${id}/customer`).send({}).expect(400);
    await admin.put(`/api/v1/projects/${id}/customer`).send({ customerPartyId: party, newCustomerName: "Both" }).expect(400);
    expect(await contractParty(id)).toEqual([null]);
  });
});
