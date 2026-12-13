import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayIn } from "../src/common/dates";
import { DB } from "../src/common/db.module";
import { type RequestContext } from "../src/common/request-context";
import { loadAccess } from "../src/roles/access";
import { ScheduleService } from "../src/schedule/schedule.service";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Res = Awaited<ReturnType<Agent["get"]>>;

const day = (n: number) => {
  const d = new Date(`${todayIn("Asia/Kolkata")}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Hard stops (ADR 0026, plan B2): each guarded action answers 409 with the blocking gaps while one is open, and goes
 * through once it is fixed. The gaps are opened by clearing a field behind the API's back, because the API itself
 * refuses to clear a rate or unit on a confirmed item.
 *
 * Project: a customer, Block A, and BOQ 1 Concrete > 1.1 Slabs 100 m3 @ 1,000 and 1.2 Columns 50 m3 @ 2,000, both at
 * Block A.
 */
describe("data gap guards", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let db: Client;
  let projectId: string;
  let slabs: string;
  let columns: string;
  let slabsA: string;
  let columnsA: string;
  let blockA: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const decide = (agent: Agent, requestId: string, action: string) => agent.post(`/api/v1/approvals/${requestId}/decision`).send({ action });

  /** Runs `fn` with a field of a BOQ item cleared, then puts the value back. */
  const without = async <T>(itemId: string, field: "rate" | "quantity" | "unit", fn: () => Promise<T>): Promise<T> => {
    const before = (await db.query(`select ${field} from boq_items where id = $1`, [itemId])).rows[0][field] as unknown;
    await db.query(`update boq_items set ${field} = null where id = $1`, [itemId]);
    try {
      return await fn();
    } finally {
      await db.query(`update boq_items set ${field} = $2 where id = $1`, [itemId, before]);
    }
  };
  const ctxOf = async (email: string): Promise<RequestContext> => {
    const m = (
      await db.query(`select m.id, m.tenant_id, m.identity_id, m.role from memberships m join identities i on i.id = m.identity_id where i.email = $1`, [email])
    ).rows[0] as { id: string; tenant_id: string; identity_id: string; role: string };
    const caller = { tenantId: m.tenant_id, identityId: m.identity_id, membershipId: m.id, role: m.role, source: "ui" as const };
    return { ...caller, access: (await loadAccess(app.get(DB), m.tenant_id, m.id))! };
  };
  /** A 409 refused for data gaps: the action and the rules of the gaps it lists. */
  const refused = (res: Res) => {
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.code, JSON.stringify(res.body)).toBe("data_gaps");
    return { action: res.body.action as string, rules: (res.body.gaps as { rule: string; count: number }[]).map((g) => [g.rule, g.count]), message: res.body.message as string };
  };

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-GUARD", name: "Guarded Tower", vertical: "building", newCustomerName: "Guard Developers" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id
       where i.email in ('qs@navkar.demo', 'site@navkar.demo') on conflict do nothing`,
      [projectId],
    );
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id as string;
    blockA = (await pm.post(url("/locations")).send({ nodeType: "building", name: "Block A", parentId: siteNode }).expect(201)).body.id as string;
    const concrete = (await pm.post(url("/boq/items")).send({ code: "1", name: "Concrete" }).expect(201)).body.id as string;
    slabs = (await pm.post(url("/boq/items")).send({ parentId: concrete, code: "1.1", name: "Slabs", unit: "m3", quantity: 100, rate: 1000 }).expect(201)).body.id;
    columns = (await pm.post(url("/boq/items")).send({ parentId: concrete, code: "1.2", name: "Columns", unit: "m3", quantity: 50, rate: 2000 }).expect(201)).body.id;
    const allocate = async (boqItemId: string, quantity: number) => (await pm.post(url("/allocations")).send({ boqItemId, locationNodeId: blockA, quantity }).expect(201)).body.id as string;
    slabsA = await allocate(slabs, 100);
    columnsA = await allocate(columns, 50);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("BOQ submit: refused while an item has no rate, submitted once it has one", async () => {
    const res = await without(columns, "rate", () => pm.post(url("/boq/submit")).send({}));
    expect(refused(res)).toEqual({
      action: "boq_submit",
      rules: [["boq_item_no_rate", 1]],
      message: "To submit the BOQ for approval, first fix these: 1 BOQ item has no rate.",
    });
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await decide(qs, req.id, "approve").expect(200);
  });

  it("progress: refused on an item with no unit, while progress on another item still goes through", async () => {
    const progress = (allocationId: string, quantity: number) =>
      pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-1), entries: [{ allocationId, quantity }] });
    await without(columns, "unit", async () => {
      expect(refused(await progress(columnsA, 5))).toEqual({
        action: "progress_record",
        rules: [["boq_item_no_unit", 1]],
        message: "To record a progress update, first fix these: 1 BOQ item has no unit.",
      });
      const both = await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-1), entries: [{ allocationId: slabsA, quantity: 1 }, { allocationId: columnsA, quantity: 1 }] });
      expect(refused(both).rules).toEqual([["boq_item_no_unit", 1]]);
      await progress(slabsA, 10).expect(201);
    });
    await progress(columnsA, 5).expect(201);
    const entries = (await pm.get(url("/progress-entries")).expect(200)).body as { allocationId: string; quantity: string }[];
    expect(entries.map((e) => [e.allocationId, Number(e.quantity)]).sort()).toEqual([[columnsA, 5], [slabsA, 10]].sort());
  });

  it("bills: creating and submitting a bill are refused while any item lacks a rate or quantity, and go through once fixed", async () => {
    const m = (await site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(-2), rows: [{ quantity: "10" }] }).expect(201)).body as { id: string };
    const mReq = (await site.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string };
    await decide(pm, mReq.id, "approve").expect(200);

    const create = () => pm.post(url("/bills")).send({ billDate: day(-1) });
    expect(refused(await without(columns, "rate", create))).toEqual({
      action: "bill_create",
      rules: [["boq_item_no_rate", 1]],
      message: "To create a running bill, first fix these: 1 BOQ item has no rate.",
    });
    const bill = (await create().expect(201)).body as { id: string };

    const submit = () => pm.post(url(`/bills/${bill.id}/submit`)).send({});
    expect(refused(await without(columns, "quantity", submit))).toMatchObject({ action: "bill_submit", rules: [["boq_item_no_quantity", 1]] });
    await submit().expect(201);
  });

  it("baseline: saving one is refused while an item has no rate; the project import's own baseline 1 is not", async () => {
    await db.query(
      `insert into activities (tenant_id, project_id, wbs, name, planned_start, planned_finish) select tenant_id, id, '1', 'Slab pour', $2, $3 from projects where id = $1`,
      [projectId, day(10), day(40)],
    );
    const save = (name: string) => pm.post(url("/baselines")).send({ name });
    await without(slabs, "rate", async () => {
      expect(refused(await save("Contract"))).toEqual({
        action: "baseline_save",
        rules: [["boq_item_no_rate", 1]],
        message: "To save a baseline, first fix these: 1 BOQ item has no rate.",
      });
      const imported = await app.get(ScheduleService).freezeImportBaseline(await ctxOf("pm@navkar.demo"), projectId, { name: "Baseline 1 (from file)" });
      expect(imported.name).toBe("Baseline 1 (from file)");
    });
    expect((await save("Contract").expect(201)).body).toMatchObject({ name: "Contract" });
  });

  it("AI observations: accepting one records progress, so it is refused on an item with no unit like a site update", async () => {
    const admin = await loginAs(app, "admin@navkar.demo");
    const key = (await admin.post("/api/v1/api-keys").send({ name: "Photon guards" }).expect(201)).body.key as string;
    const observation = (await request(app.getHttpServer())
      .post("/api/v1/observations")
      .set("authorization", `Bearer ${key}`)
      .send({
        idempotencyKey: `guards-${Date.now()}`,
        projectId,
        locationNodeId: blockA,
        allocationId: columnsA,
        stage: "started",
        estimatedPercent: 20,
        confidence: 0.9,
        modelName: "photon-structure",
        modelVersion: "2.3.1",
        captureDeviceId: "CAM-01",
        capturedAt: new Date().toISOString(),
        evidence: [{ kind: "frame", url: "https://photon.example/frames/guards.jpg" }],
      })
      .expect(201)).body.observation as { id: string };
    const accept = () => pm.post(url(`/observations/${observation.id}/accept`));
    expect(refused(await without(columns, "unit", accept))).toMatchObject({ action: "progress_record", rules: [["boq_item_no_unit", 1]] });
    expect((await accept().expect(201)).body.progressEntry).toMatchObject({ quantity: "5.0000" });
  });
});
