import ExcelJS from "exceljs";
import { Client } from "pg";
import request from "supertest";
import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

const binary = (req: ReturnType<Agent["get"]>) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

/** The first sheet as header and data rows (cell values by header). */
async function sheet(body: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(body as unknown as ArrayBuffer);
  const ws = wb.worksheets[0]!;
  const header = (ws.getRow(1).values as unknown[]).slice(1).map(String);
  const rows: Record<string, unknown>[] = [];
  for (let r = 2; r <= ws.rowCount; r++) rows.push(Object.fromEntries(header.map((h, i) => [h, ws.getRow(r).getCell(i + 1).value])));
  return { name: ws.name, header, rows, ws };
}

const get = async (agent: Agent, url: string) => sheet((await binary(agent.get(`/api/v1${url}`)).expect(200)).body);

/**
 * Metadata-driven Excel export and import templates (backlog F1a, domain model 20.3, ADR 0021): every entity exports
 * with the filters of its screen and only the columns the role sees, and every export is audited.
 */
describe("entity exports", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let site: Agent;
  let admin: Agent;
  let building: string;
  let road: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [admin, pm, site] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo"].map((e) => loginAs(app, e)));
    building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
    road = (await db.query(`select id from projects where vertical = 'road' order by created_at limit 1`)).rows[0].id;
  });

  afterAll(async () => {
    await admin.delete("/api/v1/approval-workflows/variation");
    await db.end();
    await app.close();
  });

  /** A new member of the demo tenant with a role made for the test, signed in by phone code. */
  const memberWithRole = async (key: string, permissions: Record<string, string[]>, projectId?: string) => {
    const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
    await db.query(`insert into roles (tenant_id, key, name, permissions, fields) values ($1, $2, $2, $3, '[]') on conflict (tenant_id, key) do update set permissions = excluded.permissions`, [tenant, key, JSON.stringify(permissions)]);
    const phone = `+9190${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, $2, $3, 'Test member') returning id`, [tenant, `${phone.slice(1)}@navkar.test`, phone])).rows[0].id;
    const membership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, $3) returning id`, [tenant, identity, key])).rows[0].id;
    if (projectId) await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [projectId, membership, tenant]);
    const agent = request.agent(app.getHttpServer());
    const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
    await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
    return agent;
  };

  const lastExport = async (entityType: string) =>
    (await db.query(`select a.entity_id, a.after, i.email from audit_log a join identities i on i.id = a.actor_id where a.action = 'export' and a.entity_type = $1 order by a.at desc limit 1`, [entityType])).rows[0];

  it("exports the BOQ with the columns it always had and the category, and audits it", async () => {
    const boq = (await pm.get(`/api/v1/projects/${building}/boq`).expect(200)).body as { code: string; category: string | null }[];
    const file = await get(pm, `/projects/${building}/boq/export`);
    expect(file.name).toBe("BOQ");
    expect(file.header).toEqual(["Code", "BOQ item", "Description", "Category", "Unit", "Quantity", "Rate", "Amount", "Budget quantity", "Budget rate", "Budget amount", "Allocated", "Done", "Status"]);
    expect(file.rows).toHaveLength(boq.length);
    // Categories by their label, so the file reads well and imports back to the same keys.
    expect(file.rows.find((r) => r.Code === "2.2")!.Category).toBe("Structure");
    expect(file.rows.find((r) => r.Code === "1.2")!.Category).toBeNull();
    // Parents carry rolled-up amounts and no quantity or rate of their own.
    const parent = file.rows.find((r) => r.Quantity === null && typeof r.Amount === "number");
    expect(parent).toBeDefined();
    expect(parent!.Rate).toBeNull();
    expect(await lastExport("boq_item")).toMatchObject({ entity_id: building, email: "pm@navkar.demo", after: { fileName: "WFR-01-boq.xlsx", filters: {}, rows: boq.length } });
  });

  it("leaves rate, amount and budget columns out for a role that does not see them", async () => {
    const file = await get(site, `/projects/${building}/boq/export`);
    expect(file.header).toEqual(["Code", "BOQ item", "Description", "Category", "Unit", "Quantity", "Budget quantity", "Allocated", "Done", "Status"]);
    expect((await lastExport("boq_item")).after.columns).not.toContain("budgetRate");
  });

  it("exports with the screen's search", async () => {
    const boq = (await pm.get(`/api/v1/projects/${building}/boq`).expect(200)).body as { code: string; name: string; description: string | null }[];
    const word = boq.find((r) => r.name.length > 4)!.name.split(" ")[0]!.toLowerCase();
    const matching = boq.filter((r) => [r.code, r.name, r.description ?? ""].some((t) => t.toLowerCase().includes(word)));
    const file = await get(pm, `/projects/${building}/boq/export?search=${encodeURIComponent(word)}`);
    expect(file.rows.map((r) => r.Code)).toEqual(matching.map((r) => r.code));
    expect(matching.length).toBeLessThan(boq.length);
    expect((await lastExport("boq_item")).after.filters).toEqual({ search: word });
  });

  it("exports the allocations of one item, with amounts only for a role that sees them", async () => {
    const all = (await pm.get(`/api/v1/projects/${building}/allocations`).expect(200)).body as { boqItemId: string; itemCode: string; quantity: string; rate: string }[];
    const one = all[0]!;
    const mine = all.filter((a) => a.boqItemId === one.boqItemId);
    const file = await get(pm, `/projects/${building}/allocations/export?boqItemId=${one.boqItemId}`);
    expect(file.name).toBe("Allocations");
    expect(file.header).toEqual(["BOQ item code", "BOQ item", "Location code", "Location", "Location type", "Quantity", "Unit", "From chainage", "To chainage", "Side", "Layer", "Rate", "Amount", "Done"]);
    expect(file.rows).toHaveLength(mine.length);
    expect(file.rows.every((r) => r["BOQ item code"] === one.itemCode)).toBe(true);
    expect(file.rows[0]!.Amount).toBeCloseTo(Number(mine[0]!.quantity) * Number(mine[0]!.rate), 2);
    const blind = await get(site, `/projects/${building}/allocations/export?boqItemId=${one.boqItemId}`);
    expect(blind.header).not.toContain("Rate");
    expect(blind.header).not.toContain("Amount");
    expect(await lastExport("allocation")).toMatchObject({ entity_id: building, after: { filters: { boqItemId: one.boqItemId }, rows: mine.length } });
  });

  it("exports the schedule, or only its critical tasks", async () => {
    const acts = (await pm.get(`/api/v1/projects/${building}/activities`).expect(200)).body as { wbs: string; critical: boolean; isSummary: boolean }[];
    const file = await get(pm, `/projects/${building}/activities/export`);
    expect(file.name).toBe("Schedule");
    expect(file.header.slice(0, 3)).toEqual(["WBS", "Activity", "Planned start"]);
    expect(file.header).toContain("Value");
    expect(file.rows.map((r) => r.WBS)).toEqual(acts.map((a) => a.wbs));
    const critical = await get(pm, `/projects/${building}/activities/export?critical=true`);
    expect(critical.rows.map((r) => r.WBS)).toEqual(acts.filter((a) => a.critical && !a.isSummary).map((a) => a.wbs));
    expect((await get(site, `/projects/${building}/activities/export`)).header).not.toContain("Value");
    expect((await lastExport("activity")).after.rows).toBe(acts.length);
  });

  it("exports locations in outline order with their parent's code, labelled by the project's vertical", async () => {
    const nodes = (await pm.get(`/api/v1/projects/${road}/locations`).expect(200)).body as { id: string; parentId: string | null; code: string; nodeType: string }[];
    const file = await get(site, `/projects/${road}/locations/export`);
    expect(file.header).toEqual(["Code", "Location", "Type", "Parent code", "From chainage", "To chainage", "Side", "Allocations"]);
    expect(file.rows).toHaveLength(nodes.length);
    const codeOf = new Map(nodes.map((n) => [n.id, n.code]));
    const seen = new Set<unknown>();
    for (const r of file.rows) {
      const node = nodes.find((n) => n.code === r.Code)!;
      expect(r["Parent code"]).toBe(node.parentId ? codeOf.get(node.parentId) : null);
      if (r["Parent code"]) expect(seen.has(r["Parent code"])).toBe(true);
      seen.add(r.Code);
    }
    expect(file.rows.map((r) => r.Type)).toContain("Package");
    const stretches = await get(site, `/projects/${road}/locations/export?nodeType=stretch`);
    expect(stretches.rows.length).toBe(nodes.filter((n) => n.nodeType === "stretch").length);
    expect(await lastExport("location_node")).toMatchObject({ entity_id: road, email: "site@navkar.demo" });
  });

  it("exports the company's parties, filtered by role", async () => {
    const customers = (await pm.get(`/api/v1/parties?role=customer`).expect(200)).body as { name: string }[];
    const file = await get(pm, `/parties/export?role=customer`);
    expect(file.header).toEqual(["Name", "Roles", "GSTIN", "Legal name", "Trade name", "Address", "State", "GST status"]);
    expect(file.rows.map((r) => r.Name)).toEqual(customers.map((c) => c.name));
    expect(file.rows.every((r) => r.Roles === "Customer")).toBe(true);
    expect(await lastExport("party")).toMatchObject({ entity_id: null, after: { filters: { role: "customer" }, rows: customers.length } });
    await pm.get(`/api/v1/parties/export?role=landlord`).expect(400);
  });

  it("refuses an export without the export action", async () => {
    const viewer = await memberWithRole("viewer_no_export", { projects: ["view"], boq: ["view"] }, building);
    await viewer.get(`/api/v1/projects/${building}/boq`).expect(200);
    await viewer.get(`/api/v1/projects/${building}/boq/export`).expect(403);
    await viewer.get(`/api/v1/parties/export`).expect(403);
  });

  describe("import templates", () => {
    it("have the input columns the role may fill, a guidance row and drop-downs of allowed values", async () => {
      const file = await get(pm, `/projects/${road}/locations/template`);
      expect(file.header).toEqual(["Code", "Location", "Type", "Parent code", "From chainage", "To chainage", "Side"]);
      expect(file.rows).toHaveLength(1);
      expect(String(file.rows[0]!.Type)).toBe("Required. One of: Package, Stretch, Segment, Structure.");
      expect(file.ws.getCell("C3").dataValidation).toMatchObject({ type: "list", formulae: ['"Package,Stretch,Segment,Structure"'] });
      const boq = await get(pm, `/projects/${building}/boq/template`);
      expect(boq.header).toEqual(["Code", "BOQ item", "Description", "Category", "Unit", "Quantity", "Rate", "Budget quantity", "Budget rate", "Parent code"]);
      // The category column offers the categories of the project's vertical pack.
      expect(String(boq.rows[0]!.Category)).toMatch(/^Optional\. One of: Structure, Masonry, Finishes\. /);
      expect(boq.ws.getCell("D3").dataValidation).toMatchObject({ type: "list", formulae: ['"Structure,Masonry,Finishes"'] });
      expect(String((await get(pm, `/projects/${road}/boq/template`)).rows[0]!.Category)).toMatch(/^Optional\. Leave empty/);
      expect((await get(pm, `/parties/template`)).header).toEqual(["Name", "Roles", "GSTIN"]);
      expect((await get(pm, `/projects/${building}/activities/template`)).header).toEqual(["WBS", "Activity", "Planned start", "Planned finish", "Duration", "Predecessors", "Owner", "Location", "BOQ items", "Cost loading"]);
      expect((await get(pm, `/projects/${road}/allocations/template`)).header).toEqual(["BOQ item code", "Location code", "Quantity", "From chainage", "To chainage", "Side", "Layer"]);
    });

    it("need the create action, as an import does", async () => {
      await site.get(`/api/v1/projects/${building}/boq/template`).expect(403);
    });
  });

  describe("approval workflow thresholds", () => {
    it("are contract money: hidden from a role without it, and it cannot drop them", async () => {
      const steps = [
        { name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null },
        { name: "Director", approver: { kind: "role", role: "admin" }, minAmount: "5000000" },
      ];
      await admin.put("/api/v1/approval-workflows/variation").send({ steps }).expect(200);
      const mine = (await site.get("/api/v1/approval-workflows").expect(200)).body as { recordType: string; steps: { minAmount: string | null }[] }[];
      expect(mine.find((w) => w.recordType === "variation")!.steps.map((s) => s.minAmount)).toEqual([null, null]);
      const admins = (await admin.get("/api/v1/approval-workflows").expect(200)).body as typeof mine;
      expect(admins.find((w) => w.recordType === "variation")!.steps.map((s) => s.minAmount)).toEqual([null, "5000000"]);

      // A role that edits settings without seeing contract amounts may not overwrite or reset the thresholds.
      const clerk = await memberWithRole("workflow_clerk", { settings: ["view", "edit"] });
      const blanked = steps.map((s) => ({ ...s, minAmount: null }));
      expect((await clerk.put("/api/v1/approval-workflows/variation").send({ steps: blanked }).expect(403)).body.message).toMatch(/contract amounts/);
      await clerk.delete("/api/v1/approval-workflows/variation").expect(403);
      await admin.delete("/api/v1/approval-workflows/variation").expect(200);
      await clerk.put("/api/v1/approval-workflows/variation").send({ steps: blanked.slice(0, 1) }).expect(200);
    });
  });
});
