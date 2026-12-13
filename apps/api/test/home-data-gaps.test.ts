import { type INestApplication } from "@nestjs/common";
import { type DataGap, GAP_RULE_KEYS } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

interface ProjectSetup {
  total: number;
  done: number;
  groups: { area: string; gaps: DataGap[] }[];
}
interface ProjectHome {
  widgets: string[];
  setup: ProjectSetup | null;
}
interface Attention {
  kind: string;
  projectId: string;
  projectName: string;
  count: number;
}
interface Portfolio {
  projects: { id: string; code: string }[];
  attention: Attention[];
}

/**
 * Data gaps on the home screens (ADR 0023, 0026): the "Project setup" widget on the project overview lists a project's
 * open gaps by area with a done count, and the portfolio's needs attention list marks projects with blocking gaps.
 */
describe("data gaps on the home screens", () => {
  let app: INestApplication;
  let admin: Agent;
  let site: Agent;
  let db: Client;
  let seeded: Record<string, string>;
  let n = 0;

  /** A new building project of the demo company, with the site engineer as a member. No customer unless given. */
  const newProject = async (opts: { customer?: string } = {}) => {
    const code = `HGAP-${++n}`;
    const body = { code, name: `Home gaps ${n}`, vertical: "building", ...(opts.customer ? { newCustomerName: opts.customer } : {}) };
    const id = (await admin.post("/api/v1/projects").send(body).expect(201)).body.id as string;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'site@navkar.demo'`,
      [id],
    );
    return id;
  };
  const addItem = (projectId: string, values: Record<string, unknown>) => admin.post(`/api/v1/projects/${projectId}/boq/items`).send({ name: `Item ${++n}`, ...values }).expect(201);
  const home = async (who: Agent, projectId: string) => (await who.get(`/api/v1/projects/${projectId}/home`).expect(200)).body as ProjectHome;
  const portfolio = async (who: Agent) => (await who.get("/api/v1/portfolio").expect(200)).body as Portfolio;

  beforeAll(async () => {
    app = await createTestApp();
    [admin, site] = await Promise.all([loginAs(app, "admin@navkar.demo"), loginAs(app, "site@navkar.demo")]);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const list = (await admin.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    seeded = Object.fromEntries(list.map((p) => [p.code, p.id]));
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe("project setup widget", () => {
    it("is in the project overview's widgets, first", async () => {
      expect((await home(admin, seeded["WFR-01"]!)).widgets[0]).toBe("setup");
    });

    it("on a seeded project has every rule done and nothing open", async () => {
      expect((await home(admin, seeded["WFR-01"]!)).setup).toEqual({ total: GAP_RULE_KEYS.length, done: GAP_RULE_KEYS.length, groups: [] });
    });

    it("groups the open gaps by the area where each is fixed, blocking first, with the gaps endpoint's own entries", async () => {
      const id = await newProject();
      await addItem(id, { unit: "m3", quantity: 10 });
      await addItem(id, {});
      const setup = (await home(admin, id)).setup!;
      const endpoint = (await admin.get(`/api/v1/projects/${id}/gaps`).expect(200)).body.gaps as DataGap[];
      const byRule = Object.fromEntries(endpoint.map((g) => [g.rule, g]));
      // A new project: BOQ items with no rate, quantity or unit, no customer, and no baseline.
      expect(setup.groups.map((g) => [g.area, g.gaps.map((x) => x.rule)])).toEqual([
        ["boq", ["boq_item_no_rate", "boq_item_no_quantity", "boq_item_no_unit"]],
        ["project", ["contract_no_customer"]],
        ["schedule", ["no_baseline"]],
      ]);
      for (const g of setup.groups) for (const gap of g.gaps) expect(gap).toEqual(byRule[gap.rule]);
      expect(setup.total).toBe(GAP_RULE_KEYS.length);
      expect(setup.done).toBe(GAP_RULE_KEYS.length - endpoint.length);
    });

    it("counts only the rules the role can see: a site engineer is never told about rates", async () => {
      const id = await newProject({ customer: "A developer" });
      await addItem(id, { unit: "m3", quantity: 10 });
      const setup = (await home(site, id)).setup!;
      const rules = setup.groups.flatMap((g) => g.gaps.map((x) => x.rule));
      expect(rules).not.toContain("boq_item_no_rate");
      const seen = (await site.get(`/api/v1/projects/${id}/gaps`).expect(200)).body.gaps as DataGap[];
      expect(rules.sort()).toEqual(seen.map((g) => g.rule).sort());
      expect(setup.total).toBe(GAP_RULE_KEYS.length - 1);
      expect(setup.done).toBe(setup.total - seen.length);
    });

    it("is not worked out when the company's layout hides it", async () => {
      const id = await newProject();
      const layout = { portfolio: { order: [], hidden: [] }, project: { order: [], hidden: ["setup"] } };
      await admin.patch("/api/v1/settings").send({ set: { homeLayout: layout } }).expect(200);
      try {
        const h = await home(admin, id);
        expect(h.widgets).not.toContain("setup");
        expect(h.setup).toBeNull();
      } finally {
        await admin.patch("/api/v1/settings").send({ reset: ["homeLayout"] }).expect(200);
      }
    });
  });

  describe("portfolio attention", () => {
    const gapItems = (p: Portfolio) => p.attention.filter((a) => a.kind === "blocking_gaps");

    it("marks no seeded project", async () => {
      const seededIds = [seeded["WFR-01"], seeded["SH17-W"]];
      expect(gapItems(await portfolio(admin)).filter((a) => seededIds.includes(a.projectId))).toEqual([]);
    });

    it("marks each project with blocking gaps, counting the blocking gaps the caller can see", async () => {
      const id = await newProject();
      await addItem(id, {});
      const blocking = ((await admin.get(`/api/v1/projects/${id}/gaps`).expect(200)).body.gaps as DataGap[]).filter((g) => g.severity === "blocking");
      expect(blocking.map((g) => g.rule)).toEqual(["boq_item_no_rate", "boq_item_no_quantity", "boq_item_no_unit", "contract_no_customer"]);
      expect(gapItems(await portfolio(admin)).filter((a) => a.projectId === id)).toEqual([{ kind: "blocking_gaps", projectId: id, projectName: expect.any(String), count: 4 }]);
    });

    it("leaves a project out for a role that cannot see its only blocking gap, and drops it once fixed", async () => {
      const id = await newProject({ customer: "A developer" });
      const item = (await addItem(id, { unit: "m3", quantity: 10 })).body as { id: string };
      expect(gapItems(await portfolio(admin)).find((a) => a.projectId === id)?.count).toBe(1);
      expect(gapItems(await portfolio(site)).find((a) => a.projectId === id)).toBeUndefined();
      await admin.patch(`/api/v1/projects/${id}/boq/items/${item.id}`).send({ rate: 100 }).expect(200);
      expect(gapItems(await portfolio(admin)).find((a) => a.projectId === id)).toBeUndefined();
    });

    it("agrees with each project's gaps endpoint on every project in the portfolio", async () => {
      const home = await portfolio(admin);
      for (const p of home.projects) {
        const blocking = ((await admin.get(`/api/v1/projects/${p.id}/gaps`).expect(200)).body.gaps as DataGap[]).filter((g) => g.severity === "blocking").length;
        expect(gapItems(home).find((a) => a.projectId === p.id)?.count ?? 0, p.code).toBe(blocking);
      }
    });
  });
});
