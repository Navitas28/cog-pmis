import { type INestApplication } from "@nestjs/common";
import { SENSITIVE_FIELDS, SYSTEM_ROLES } from "@pmis/shared";
import ExcelJS from "exceljs";
import { Client } from "pg";
import request from "supertest";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** Every field name the sensitivity registry tags, to scan whole responses for money. */
const MONEY_FIELDS = new Set(Object.values(SENSITIVE_FIELDS).flatMap((f) => Object.keys(f)));

/**
 * Paths (array indexes dropped) of money fields that are not null anywhere in a response. A few names mean a quantity
 * in some records (the achieved quantity of a period row); `quantities` lists those paths.
 */
function moneyLeaks(value: unknown, quantities: string[] = [], path = "$"): string[] {
  if (Array.isArray(value)) return [...new Set(value.flatMap((v) => moneyLeaks(v, quantities, `${path}[]`)))];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => {
    const here = `${path}.${k}`;
    const leak = MONEY_FIELDS.has(k) && v !== null && v !== undefined && !quantities.includes(here);
    return [...(leak ? [here] : []), ...moneyLeaks(v, quantities, here)];
  });
}

const binary = (req: ReturnType<Agent["get"]>) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

/** Signs in with a phone code, as the person added by this test would (ADR 0016). */
async function loginByPhone(app: INestApplication, phone: string) {
  const agent = request.agent(app.getHttpServer());
  const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
  return agent;
}

async function pdfText(body: Buffer) {
  return (await extractText(await getDocumentProxy(new Uint8Array(body)), { mergePages: true })).text;
}

async function excelHeader(body: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body as unknown as ArrayBuffer);
  const ws = wb.worksheets[0]!;
  return { header: (ws.getRow(1).values as unknown[]).filter((v) => typeof v === "string") as string[], rows: ws.rowCount };
}

/** A small BOQ file with rate, amount and budget rate columns, for the import analysis. */
async function boqFile() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate", "Amount", "Budget rate"]);
  ws.addRow(["1", "Slabs", "m3", 100, 1000, 100000, 800]);
  ws.addRow(["2", "Columns", "m3", 50, 2000, 100000, 1700]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The sample cells of the BOQ import analysis per column header (the import engine's upload answer). */
async function analysedSample(agent: Agent, projectId: string) {
  const a = (await agent.post(`/api/v1/projects/${projectId}/imports/boq_item`).attach("file", await boqFile(), "boq.xlsx").expect(201)).body as {
    headers: (string | null)[];
    sample: (string | null)[][];
  };
  return Object.fromEntries(a.headers.map((h, c) => [h, a.sample.map((r) => r[c])]));
}

/**
 * Configurable roles and field visibility (backlog E2, ADR 0019), with the two acceptance checks:
 * a role without cost access sees no rates or amounts in screens, Excel exports or reports; and removing approve from
 * the project manager role stops that user getting BOQ approvals.
 * Every change to shared rows (the project manager role, the BOQ workflow) is undone in afterAll.
 */
describe("configurable roles", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let other: Agent;
  let building: string;
  let blindMembership: string;
  let blind: Agent;
  let customRole: string;

  const pmPermissions = SYSTEM_ROLES.project_manager.permissions;
  const roleBody = (fields: string[], name = "Site QS without cost") => ({ name, description: "Quantities only", allProjects: false, permissions: pmPermissions, fields });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [admin, pm, qs, site, other] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo", "qs@navkar.demo", "site@navkar.demo", "owner@otherco.demo"].map((e) => loginAs(app, e)));
    building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
    // A new person on the building project, starting as a site engineer.
    const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
    const identity = (
      await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'blind@navkar.demo', '+919000000099', 'Bina Lal') returning id`, [tenant])
    ).rows[0].id;
    blindMembership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'site_engineer') returning id`, [tenant, identity])).rows[0].id;
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [building, blindMembership, tenant]);
    blind = await loginByPhone(app, "+919000000099");
  });

  afterAll(async () => {
    await admin.put("/api/v1/roles/project_manager").send({ name: "Project manager", allProjects: false, permissions: pmPermissions, fields: SYSTEM_ROLES.project_manager.fields });
    await admin.delete("/api/v1/approval-workflows/boq");
    await db.end();
    await app.close();
  });

  describe("a role without cost access", () => {
    it("is created by an admin and assigned to a member, and applies to their next request", async () => {
      const created = await admin.post("/api/v1/roles").send(roleBody([])).expect(201);
      customRole = created.body.key;
      expect(created.body).toMatchObject({ key: "site_qs_without_cost", name: "Site QS without cost", system: false, fields: [], memberCount: 0 });
      // Same session as before the change: roles are loaded per request.
      expect((await blind.get(`/api/v1/projects/${building}/boq`).expect(200)).body.some((r: { rate: string | null }) => r.rate === null)).toBe(true);
      await admin.put(`/api/v1/members/${blindMembership}/role`).send({ role: customRole }).expect(200);
      const me = (await blind.get("/api/v1/auth/me").expect(200)).body;
      expect(me.role).toBe(customRole);
      expect(me.access).toMatchObject({ role: { key: customRole, name: "Site QS without cost", system: false }, fields: [], allProjects: false });
      expect(me.access.permissions.boq).toContain("edit");
    });

    it("sees no rates or amounts on any screen, while a project manager does", async () => {
      const url = (p: string) => `/api/v1/projects/${building}${p}`;
      const closed = (await pm.get(url("/periods")).expect(200)).body.periods.find((p: { status: string }) => p.status === "closed");
      const screens = [
        url("/boq"),
        url("/allocations"),
        url("/item-position"),
        url("/variations"),
        url("/measurements"),
        url("/bills"),
        url("/bills/ledger"),
        url("/receipts"),
        url("/payment-terms"),
        url("/cash-flow"),
        url("/cash-flow/forecast"),
        url("/progress/locations"),
        url("/progress/curve"),
        url("/activities"),
        url("/baselines"),
        url("/periods"),
        url(`/periods/${closed.id}`),
        url("/approvals"),
        "/api/v1/portfolio",
        "/api/v1/projects",
      ];
      const quantities = ["$.rows[].achieved"];
      const leaks: Record<string, string[]> = {};
      for (const s of screens) {
        const found = moneyLeaks((await blind.get(s).expect(200)).body, quantities);
        if (found.length) leaks[s] = found;
      }
      expect(leaks).toEqual({});
      // The same screens carry money for a project manager, so the scan is not vacuous.
      for (const s of [url("/boq"), url("/item-position"), url("/bills"), url("/cash-flow/forecast"), "/api/v1/portfolio"]) {
        expect(moneyLeaks((await pm.get(s).expect(200)).body).length, s).toBeGreaterThan(0);
      }
      // Quantities and percents stay.
      const boq = (await blind.get(url("/boq")).expect(200)).body as { isLeaf: boolean; quantity: string | null }[];
      expect(boq.filter((r) => r.isLeaf).every((r) => r.quantity !== null)).toBe(true);
      const curve = (await blind.get(url("/progress/curve")).expect(200)).body;
      expect(curve.achievedPercentToDate).not.toBeNull();
    });

    it("gets a BOQ Excel export without rate, amount or budget columns", async () => {
      const mine = await excelHeader((await binary(blind.get(`/api/v1/projects/${building}/boq/export`)).expect(200)).body);
      expect(mine.header).toEqual(expect.arrayContaining(["Code", "Quantity", "Unit"]));
      for (const col of ["Rate", "Amount", "Budget rate", "Budget amount"]) expect(mine.header).not.toContain(col);
      const pms = await excelHeader((await binary(pm.get(`/api/v1/projects/${building}/boq/export`)).expect(200)).body);
      expect(pms.header).toEqual(expect.arrayContaining(["Rate", "Amount", "Budget rate", "Budget amount"]));
      expect(mine.rows).toBe(pms.rows);
    });

    it("sees no rates or amounts in the sample rows of a BOQ import analysis", async () => {
      const mine = await analysedSample(blind, building);
      expect(mine).toMatchObject({ Quantity: ["100", "50"], Rate: [null, null], Amount: [null, null], "Budget rate": [null, null] });
      expect(mine.Description).toEqual(["Slabs", "Columns"]);
      expect(await analysedSample(pm, building)).toMatchObject({ Rate: ["1000", "2000"], Amount: ["100000", "100000"], "Budget rate": ["800", "1700"] });
    });

    it("gets only the customer version of the period report, which has no money", async () => {
      const closed = (await pm.get(`/api/v1/projects/${building}/periods`).expect(200)).body.periods.find((p: { status: string }) => p.status === "closed");
      const report = (version: string, agent: Agent) => binary(agent.get(`/api/v1/projects/${building}/periods/${closed.id}/report?version=${version}`));
      const refused = await blind.get(`/api/v1/projects/${building}/periods/${closed.id}/report?version=internal`).expect(403);
      expect(refused.body.message).toMatch(/customer version/);
      const text = await pdfText((await report("customer", blind).expect(200)).body);
      expect(text).not.toMatch(/Achieved amount|Budget cost|Margin|₹/);
    });

    it("with contract money but not cost: rates and amounts, no budget, and an internal report without cost or margin", async () => {
      await admin.put(`/api/v1/roles/${customRole}`).send(roleBody(["contract_money"])).expect(200);
      const boq = (await blind.get(`/api/v1/projects/${building}/boq`).expect(200)).body as { isLeaf: boolean; rate: string | null; amount: string | null; budgetRate: string | null; budgetAmount: string | null }[];
      const leaves = boq.filter((r) => r.isLeaf);
      expect(leaves.some((r) => r.rate !== null && r.amount !== null)).toBe(true);
      expect(leaves.every((r) => r.budgetRate === null && r.budgetAmount === null)).toBe(true);
      const header = (await excelHeader((await binary(blind.get(`/api/v1/projects/${building}/boq/export`)).expect(200)).body)).header;
      expect(header).toEqual(expect.arrayContaining(["Rate", "Amount"]));
      expect(header).not.toContain("Budget rate");
      expect(await analysedSample(blind, building)).toMatchObject({ Rate: ["1000", "2000"], Amount: ["100000", "100000"], "Budget rate": [null, null] });
      const flow = (await blind.get(`/api/v1/projects/${building}/cash-flow`).expect(200)).body;
      expect(flow.periods.some((p: { inflow: unknown }) => p.inflow !== null)).toBe(true);
      expect(flow.periods.every((p: { outflow: unknown; net: unknown }) => p.outflow === null && p.net === null)).toBe(true);

      const closed = (await pm.get(`/api/v1/projects/${building}/periods`).expect(200)).body.periods.find((p: { status: string }) => p.status === "closed");
      const internal = await pdfText((await binary(blind.get(`/api/v1/projects/${building}/periods/${closed.id}/report?version=internal`)).expect(200)).body);
      expect(internal).toMatch(/Achieved amount/);
      expect(internal).not.toMatch(/Budget cost|Margin/);
      const pmInternal = await pdfText((await binary(pm.get(`/api/v1/projects/${building}/periods/${closed.id}/report?version=internal`)).expect(200)).body);
      expect(pmInternal).toMatch(/Budget cost/);
      expect(pmInternal).toMatch(/Margin/);
    });

    it("refuses inconsistent roles: margin without cost, or an action without view", async () => {
      await admin.post("/api/v1/roles").send(roleBody(["contract_money", "margin"], "Margin only")).expect(400);
      await admin.post("/api/v1/roles").send({ ...roleBody([], "No view"), permissions: { boq: ["edit"] } }).expect(400);
      await admin.post("/api/v1/roles").send({ ...roleBody([], "Bad action"), permissions: { cash: ["view", "approve"] } }).expect(400);
      await admin.post("/api/v1/roles").send(roleBody([], "site qs WITHOUT cost")).expect(409);
    });
  });

  describe("removing approve from the project manager role", () => {
    let projectId: string;
    let requestId: string;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    const approvalTasks = async (agent: Agent) =>
      ((await agent.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as { entityType: string | null; entityId: string | null }[]).filter((t) => t.entityType === "approval_request");

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-ROLES", name: "Roles Tower", vertical: "building" }).expect(201)).body.id;
      await db.query(
        `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo'`,
        [projectId],
      );
      await pm.post(url("/boq/items")).send({ name: "RCC slab", unit: "cum", quantity: 100, rate: 7500 }).expect(201);
    });

    it("gives the project manager the BOQ approval task while the role has approve", async () => {
      requestId = (await qs.post(url("/boq/submit")).send({}).expect(201)).body.id;
      expect((await approvalTasks(pm)).some((t) => t.entityId === requestId)).toBe(true);
    });

    it("then no longer lets them decide BOQ approvals, and gives them no new ones", async () => {
      const setApprove = async (on: boolean) => {
        const permissions = { ...pmPermissions, boq: pmPermissions.boq!.filter((a) => on || a !== "approve") };
        return (await admin.put("/api/v1/roles/project_manager").send({ name: "Project manager", allProjects: false, permissions, fields: SYSTEM_ROLES.project_manager.fields }).expect(200)).body;
      };
      const saved = await setApprove(false);
      expect(saved.permissions.boq).not.toContain("approve");
      expect(saved.name).toBeNull();

      // The request already pending: without approve the project manager is no longer its approver.
      const view = (await pm.get(`/api/v1/approvals/${requestId}`).expect(200)).body;
      expect(view.canDecide).toBe(false);
      expect(view.cannotDecideReason).toMatch(/does not allow approving/);
      await pm.post(`/api/v1/approvals/${requestId}/decision`).send({ action: "approve" }).expect(403);
      await pm.post(`/api/v1/approvals/${requestId}/decision`).send({ action: "reject", comment: "Rates to be checked" }).expect(403);
      // Variations still go to project managers: the change is per module.
      const pmAccess = (await pm.get("/api/v1/auth/me").expect(200)).body.access;
      expect(pmAccess.permissions.variations).toContain("approve");

      // Back for a moment to send the request back, then away again.
      await setApprove(true);
      await pm.post(`/api/v1/approvals/${requestId}/decision`).send({ action: "reject", comment: "Rates to be checked" }).expect(200);
      await setApprove(false);

      // A new submission finds no project manager to ask, so the admins are asked: an admin may decide any step (ADR 0011).
      const fallback = (await qs.post(url("/boq/submit")).send({}).expect(201)).body;
      expect((await approvalTasks(pm)).some((t) => t.entityId === fallback.id)).toBe(false);
      expect((await approvalTasks(admin)).some((t) => t.entityId === fallback.id)).toBe(true);
      await admin.post(`/api/v1/approvals/${fallback.id}/decision`).send({ action: "reject", comment: "Rates to be checked" }).expect(200);

      // Routed to admins instead, the project manager gets no task.
      await admin
        .put("/api/v1/approval-workflows/boq")
        .send({ steps: [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: "100000000" }, { name: "Director", approver: { kind: "role", role: "admin" }, minAmount: null }] })
        .expect(200);
      const routed = (await qs.post(url("/boq/submit")).send({}).expect(201)).body;
      expect((await approvalTasks(pm)).some((t) => t.entityId === routed.id)).toBe(false);
      expect((await approvalTasks(admin)).some((t) => t.entityId === routed.id)).toBe(true);
      await admin.post(`/api/v1/approvals/${routed.id}/decision`).send({ action: "reject", comment: "Test over" }).expect(200);
    });

    it("names the role in the workflow but asks only roles with approve", async () => {
      const workflows = (await admin.get("/api/v1/approval-workflows").expect(200)).body as { recordType: string; module: string }[];
      expect(workflows.find((w) => w.recordType === "boq")?.module).toBe("boq");
      expect(workflows.find((w) => w.recordType === "variation")?.module).toBe("variations");
    });
  });

  describe("tenant isolation", () => {
    it("shows each tenant only its own roles and members", async () => {
      const mine = (await other.get("/api/v1/roles").expect(200)).body as { key: string }[];
      expect(mine.map((r) => r.key).sort()).toEqual(["admin", "project_manager", "site_engineer"]);
      const members = (await other.get("/api/v1/members").expect(200)).body as { email: string }[];
      expect(members.map((m) => m.email)).toEqual(["owner@otherco.demo"]);
      await other.get(`/api/v1/roles/${customRole}`).expect(404);
    });

    it("cannot change another tenant's roles or members", async () => {
      await other.put(`/api/v1/roles/${customRole}`).send(roleBody([])).expect(404);
      await other.delete(`/api/v1/roles/${customRole}`).expect(404);
      await other.put(`/api/v1/members/${blindMembership}/role`).send({ role: "admin" }).expect(404);
    });

    it("cannot give a member a role of another tenant", async () => {
      const foreign = (await other.post("/api/v1/roles").send(roleBody([], "Other only")).expect(201)).body.key;
      await admin.put(`/api/v1/members/${blindMembership}/role`).send({ role: foreign }).expect(400);
      await other.delete(`/api/v1/roles/${foreign}`).expect(204);
    });
  });

  /**
   * Someone who manages users without being an admin (users edit, little else) must not be able to raise themselves
   * or anyone else above their own access: not by editing a role, creating one, or assigning one (ADR 0019).
   */
  describe("a user manager who is not an admin", () => {
    const managerPermissions = { users: ["view", "create", "edit", "delete"], boq: ["view"], projects: ["view"] };
    const within = { allProjects: false, permissions: { boq: ["view"] }, fields: [] as string[] };
    let manager: Agent;
    let managerMembership: string;
    let junior: string;
    let viewer: string;
    let adminMembership: string;
    const member = async (email: string, phone: string, name: string, role: string) => {
      const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
      const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, $2, $3, $4) returning id`, [tenant, email, phone, name])).rows[0].id;
      return (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, $3) returning id`, [tenant, identity, role])).rows[0].id as string;
    };

    beforeAll(async () => {
      const role = (await admin.post("/api/v1/roles").send({ name: "User manager", allProjects: false, permissions: managerPermissions, fields: [] }).expect(201)).body.key;
      viewer = (await admin.post("/api/v1/roles").send({ name: "BOQ viewer", ...within }).expect(201)).body.key;
      managerMembership = await member("manager@navkar.demo", "+919000000098", "Mira Shah", role);
      junior = await member("junior@navkar.demo", "+919000000097", "Jai Rao", viewer);
      adminMembership = (await db.query(`select m.id from memberships m join identities i on i.id = m.identity_id where i.email = 'admin@navkar.demo'`)).rows[0].id;
      manager = await loginByPhone(app, "+919000000098");
    });

    it("cannot widen a role beyond their own access, their own role included", async () => {
      const pmBefore = (await admin.get("/api/v1/roles/project_manager").expect(200)).body;
      const everything = { name: "User manager", allProjects: true, permissions: SYSTEM_ROLES.admin.permissions, fields: ["contract_money", "cost", "margin"] };
      const own = await manager.put("/api/v1/roles/user_manager").send(everything).expect(403);
      expect(own.body.message).toMatch(/Your own role does not have/);
      await manager.put("/api/v1/roles/user_manager").send({ name: "User manager", allProjects: false, permissions: { ...managerPermissions, boq: ["view", "edit"] }, fields: [] }).expect(403);
      await manager.put("/api/v1/roles/user_manager").send({ name: "User manager", allProjects: true, permissions: managerPermissions, fields: [] }).expect(403);
      await manager.put("/api/v1/roles/user_manager").send({ name: "User manager", allProjects: false, permissions: managerPermissions, fields: ["contract_money"] }).expect(403);
      // A role above them cannot be touched at all, not even narrowed.
      await manager.put("/api/v1/roles/project_manager").send({ ...everything, name: "Project manager" }).expect(403);
      await manager.put("/api/v1/roles/project_manager").send({ name: "Project manager", ...within }).expect(403);
      await manager.put("/api/v1/roles/admin").send({ ...everything, name: "Admin" }).expect(409);
      const after = (await admin.get("/api/v1/roles/user_manager").expect(200)).body;
      expect(after).toMatchObject({ allProjects: false, fields: [], permissions: managerPermissions });
      expect((await admin.get("/api/v1/roles/project_manager").expect(200)).body).toEqual(pmBefore);
    });

    it("creates and edits roles only within their own access", async () => {
      await manager.post("/api/v1/roles").send({ name: "Back door", allProjects: false, permissions: SYSTEM_ROLES.admin.permissions, fields: [] }).expect(403);
      await manager.post("/api/v1/roles").send({ name: "Back door", allProjects: true, permissions: {}, fields: [] }).expect(403);
      await manager.post("/api/v1/roles").send({ name: "Back door", allProjects: false, permissions: {}, fields: ["cost"] }).expect(403);
      const made = (await manager.post("/api/v1/roles").send({ name: "Junior viewer", ...within }).expect(201)).body.key;
      await manager.put(`/api/v1/roles/${made}`).send({ name: "Junior viewer", ...within, permissions: { boq: ["view", "export"] } }).expect(403);
      await manager.delete(`/api/v1/roles/${made}`).expect(204);
      // Deleting is within their access only too.
      const above = (await admin.post("/api/v1/roles").send({ name: "Unused cost role", allProjects: false, permissions: {}, fields: ["cost"] }).expect(201)).body.key;
      await manager.delete(`/api/v1/roles/${above}`).expect(403);
      await admin.delete(`/api/v1/roles/${above}`).expect(204);
    });

    it("cannot change their own role, or make anyone an admin, or assign a role above their own", async () => {
      const self = await manager.put(`/api/v1/members/${managerMembership}/role`).send({ role: "admin" }).expect(403);
      expect(self.body.message).toMatch(/own role/);
      await manager.put(`/api/v1/members/${managerMembership}/role`).send({ role: viewer }).expect(403);
      const toAdmin = await manager.put(`/api/v1/members/${junior}/role`).send({ role: "admin" }).expect(403);
      expect(toAdmin.body.message).toMatch(/Only an admin/);
      await manager.put(`/api/v1/members/${adminMembership}/role`).send({ role: viewer }).expect(403);
      await manager.put(`/api/v1/members/${junior}/role`).send({ role: "project_manager" }).expect(403);
      // A member whose role is above theirs stays out of reach too.
      await manager.put(`/api/v1/members/${blindMembership}/role`).send({ role: viewer }).expect(403);
      const members = (await admin.get("/api/v1/members").expect(200)).body as { id: string; role: string }[];
      expect(members.find((m) => m.id === managerMembership)?.role).toBe("user_manager");
      expect(members.find((m) => m.id === junior)?.role).toBe(viewer);
      expect(members.find((m) => m.id === adminMembership)?.role).toBe("admin");
    });

    it("assigns roles within their own access, and an admin still assigns any role", async () => {
      const made = (await manager.post("/api/v1/roles").send({ name: "Narrow viewer", ...within, permissions: { projects: ["view"] } }).expect(201)).body.key;
      expect((await manager.put(`/api/v1/members/${junior}/role`).send({ role: made }).expect(200)).body.role).toBe(made);
      expect((await admin.put(`/api/v1/members/${junior}/role`).send({ role: "admin" }).expect(200)).body.role).toBe("admin");
      // Now an admin, out of the manager's reach; another admin takes it back.
      await manager.put(`/api/v1/members/${junior}/role`).send({ role: made }).expect(403);
      expect((await admin.put(`/api/v1/members/${junior}/role`).send({ role: viewer }).expect(200)).body.role).toBe(viewer);
    });
  });

  describe("managing roles", () => {
    it("is for roles with the users module only", async () => {
      await site.get("/api/v1/members").expect(403);
      await site.post("/api/v1/roles").send(roleBody([], "Sneaky")).expect(403);
      await pm.put(`/api/v1/members/${blindMembership}/role`).send({ role: "admin" }).expect(403);
      // Reading roles is open: screens name roles with it.
      expect((await site.get("/api/v1/roles").expect(200)).body.length).toBeGreaterThanOrEqual(3);
    });

    it("keeps the admin role whole, system roles in place, and nobody changes their own role", async () => {
      const refused = await admin.put("/api/v1/roles/admin").send({ name: "Admin", allProjects: true, permissions: {}, fields: [] }).expect(409);
      expect(refused.body.message).toMatch(/always has every permission/);
      await admin.delete("/api/v1/roles/site_engineer").expect(409);
      // The only admin cannot step down: nobody changes their own role, and only another admin could change it.
      const adminMembership = (await db.query(`select m.id from memberships m join identities i on i.id = m.identity_id where i.email = 'admin@navkar.demo'`)).rows[0].id;
      const own = await admin.put(`/api/v1/members/${adminMembership}/role`).send({ role: "project_manager" }).expect(403);
      expect(own.body.message).toMatch(/own role/);
    });

    it("deletes a custom role only when nobody has it", async () => {
      await admin.delete(`/api/v1/roles/${customRole}`).expect(409);
      await admin.put(`/api/v1/members/${blindMembership}/role`).send({ role: "site_engineer" }).expect(200);
      await admin.delete(`/api/v1/roles/${customRole}`).expect(204);
      await admin.get(`/api/v1/roles/${customRole}`).expect(404);
    });

    it("refuses a deactivated member on their next request", async () => {
      await db.query(`update memberships set active = false where id = $1`, [blindMembership]);
      await blind.get("/api/v1/auth/me").expect(401);
      await db.query(`update memberships set active = true where id = $1`, [blindMembership]);
    });
  });
});
