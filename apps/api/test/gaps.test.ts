import { ConflictException, type INestApplication } from "@nestjs/common";
import { DATA_GAPS_CONFLICT, type DataGap, dataGapConflict, dataGapList, type GapAction, type GapScope } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB } from "../src/common/db.module";
import { type RequestContext } from "../src/common/request-context";
import { GapsService } from "../src/gaps/gaps.service";
import { loadAccess } from "../src/roles/access";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Item = { id: string };

/** Data gaps (ADR 0026): what a project is missing, from live data, on GET /projects/:projectId/gaps and in GapsService.require. */
describe("data gaps", () => {
  let app: INestApplication;
  let admin: Agent;
  let planner: Agent;
  let other: Agent;
  let db: Client;
  let seeded: Record<string, string>;
  let n = 0;

  const gaps = async (agent: Agent, projectId: string, area?: string): Promise<DataGap[]> => {
    const res = await agent.get(`/api/v1/projects/${projectId}/gaps${area ? `?area=${area}` : ""}`).expect(200);
    return dataGapList.parse(res.body).gaps;
  };
  const rules = async (agent: Agent, projectId: string, area?: string) => (await gaps(agent, projectId, area)).map((g) => g.rule);

  /** A new building project of the demo company, with the planner as a member. No customer unless given. */
  const newProject = async (opts: { customer?: string } = {}) => {
    const code = `GAP-${++n}`;
    const body = { code, name: `Gaps ${n}`, vertical: "building", ...(opts.customer ? { newCustomerName: opts.customer } : {}) };
    const id = (await admin.post("/api/v1/projects").send(body).expect(201)).body.id as string;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'planner@navkar.demo'`,
      [id],
    );
    return id;
  };
  const addItem = async (projectId: string, values: Record<string, unknown>) =>
    (await admin.post(`/api/v1/projects/${projectId}/boq/items`).send({ name: `Item ${++n}`, ...values }).expect(201)).body as Item;
  const complete = { unit: "m3", quantity: 10, rate: 100 };
  const addLocation = async (projectId: string, parentId: string | null, nodeType: string) =>
    (await admin.post(`/api/v1/projects/${projectId}/locations`).send({ parentId, nodeType, name: `${nodeType} ${++n}` }).expect(201)).body as { id: string };
  /** A floor under site > building > tower: the floor is the only leaf. */
  const addFloor = async (projectId: string) => {
    const site = await addLocation(projectId, null, "site");
    const building = await addLocation(projectId, site.id, "building");
    const tower = await addLocation(projectId, building.id, "tower");
    return addLocation(projectId, tower.id, "floor");
  };
  const ctxOf = async (email: string): Promise<RequestContext> => {
    const m = (
      await db.query(`select m.id, m.tenant_id, m.identity_id, m.role from memberships m join identities i on i.id = m.identity_id where i.email = $1`, [email])
    ).rows[0] as { id: string; tenant_id: string; identity_id: string; role: string };
    const caller = { tenantId: m.tenant_id, identityId: m.identity_id, membershipId: m.id, role: m.role, source: "ui" as const };
    return { ...caller, access: (await loadAccess(app.get(DB), m.tenant_id, m.id))! };
  };
  /** What GapsService.require threw: null when it let the action through, else the 409 body. */
  const refusal = async (email: string, projectId: string, action: GapAction, scope?: GapScope) => {
    try {
      await app.get(GapsService).require(await ctxOf(email), projectId, action, scope);
      return null;
    } catch (e) {
      expect(e).toBeInstanceOf(ConflictException);
      return dataGapConflict.parse((e as ConflictException).getResponse());
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    planner = await loginAs(app, "planner@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const list = (await admin.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    seeded = Object.fromEntries(list.map((p) => [p.code, p.id]));
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe("on the seeded projects", () => {
    it("finds no gaps at all, so the demo can bill, record progress and save baselines", async () => {
      expect(await gaps(admin, seeded["WFR-01"]!)).toEqual([]);
      expect(await gaps(admin, seeded["SH17-W"]!)).toEqual([]);
      for (const action of ["boq_submit", "bill_create", "bill_submit", "progress_record", "baseline_save"] as const) {
        expect(await refusal("admin@navkar.demo", seeded["WFR-01"]!, action)).toBeNull();
        expect(await refusal("admin@navkar.demo", seeded["SH17-W"]!, action)).toBeNull();
      }
    });

    it("keeps every project inside its tenant", async () => {
      await other.get(`/api/v1/projects/${seeded["WFR-01"]}/gaps`).expect(404);
    });
  });

  describe("rules", () => {
    it("a new project with no customer has a blocking customer gap first, then no baseline", async () => {
      const id = await newProject();
      const list = await gaps(admin, id);
      expect(list).toEqual([
        {
          rule: "contract_no_customer",
          severity: "blocking",
          areas: ["project", "bills", "cash"],
          blocks: ["bill_create", "bill_submit"],
          count: 1,
          message: "1 contract has no customer",
          fix: { path: "/settings", search: { section: "customer" }, label: "Set the customer" },
        },
        {
          rule: "no_baseline",
          severity: "warning",
          areas: ["schedule", "progress", "periods", "cash"],
          blocks: [],
          count: 1,
          message: "The project has no baseline",
          fix: { path: "/schedule", search: {}, label: "Save a baseline" },
        },
      ]);
    });

    it("customer: closes once the upstream contract names one", async () => {
      const id = await newProject();
      await db.query(`update contracts set party_id = (select customer_party_id from projects where code = 'WFR-01') where project_id = $1`, [id]);
      expect(await rules(admin, id)).not.toContain("contract_no_customer");
      expect(await rules(admin, await newProject({ customer: "A developer" }))).not.toContain("contract_no_customer");
    });

    it("BOQ items: counts leaf items with no rate, quantity or unit, not their parents, and closes when filled", async () => {
      const id = await newProject({ customer: "A developer" });
      const parent = await addItem(id, {});
      const a = await addItem(id, { parentId: parent.id });
      await addItem(id, { parentId: parent.id, unit: " " });
      await addItem(id, complete);
      const list = await gaps(admin, id);
      expect(list.filter((g) => g.rule.startsWith("boq_item")).map((g) => [g.rule, g.count, g.message, g.fix.search])).toEqual([
        ["boq_item_no_rate", 2, "2 BOQ items have no rate", { missing: "rate" }],
        ["boq_item_no_quantity", 2, "2 BOQ items have no quantity", { missing: "quantity" }],
        ["boq_item_no_unit", 2, "2 BOQ items have no unit", { missing: "unit" }],
      ]);
      expect(list.find((g) => g.rule === "boq_item_no_rate")).toMatchObject({ severity: "blocking", blocks: ["boq_submit", "bill_create", "bill_submit", "baseline_save"] });
      expect(list.find((g) => g.rule === "boq_item_no_unit")).toMatchObject({ severity: "blocking", blocks: ["boq_submit", "bill_create", "bill_submit", "progress_record"] });

      await admin.patch(`/api/v1/projects/${id}/boq/items/${a.id}`).send(complete).expect(200);
      expect((await gaps(admin, id)).find((g) => g.rule === "boq_item_no_rate")).toMatchObject({ count: 1, message: "1 BOQ item has no rate" });
    });

    it("BOQ items: cancelled items and items of a vendor contract are not counted", async () => {
      const id = await newProject({ customer: "A developer" });
      const cancelled = await addItem(id, {});
      await db.query(`update boq_items set status = 'cancelled' where id = $1`, [cancelled.id]);
      const vendor = (
        await db.query(`insert into contracts (tenant_id, project_id, direction, code, name) select tenant_id, id, 'downstream', 'SUB', 'Sub' from projects where id = $1 returning id`, [id])
      ).rows[0].id as string;
      await db.query(
        `insert into boq_items (tenant_id, project_id, contract_id, path, code, name) select tenant_id, $1, $2, 'v1', 'V1', 'Vendor item' from projects where id = $1`,
        [id, vendor],
      );
      expect((await rules(admin, id)).filter((r) => r.startsWith("boq_item"))).toEqual([]);
    });

    it("pending linked work: activities whose link text has no allocation yet, until they are linked", async () => {
      const id = await newProject({ customer: "A developer" });
      const floor = await addFloor(id);
      const item = await addItem(id, complete);
      const insert = `insert into activities (tenant_id, project_id, wbs, name, is_summary, link_location, link_items) select tenant_id, id, $2, $3, $4, $5, $6 from projects where id = $1 returning id`;
      const act = (await db.query(insert, [id, "1", "Pour", false, "Floor 1", null])).rows[0].id as string;
      await db.query(insert, [id, "2", "Shutter", false, null, "1.1"]);
      await db.query(insert, [id, "3", "Summary", true, "Floor 1", null]);
      await db.query(insert, [id, "4", "Plain", false, null, null]);
      expect((await gaps(admin, id)).find((g) => g.rule === "activity_pending_link")).toMatchObject({
        severity: "warning",
        count: 2,
        message: "2 activities name work that has no allocation yet",
        fix: { path: "/schedule", search: { linked: "pending" } },
      });

      const alloc = (await admin.post(`/api/v1/projects/${id}/allocations`).send({ boqItemId: item.id, locationNodeId: floor.id, quantity: 5 }).expect(201)).body as { id: string };
      await admin.put(`/api/v1/projects/${id}/activities/${act}/allocations`).send({ allocationIds: [alloc.id] }).expect(200);
      expect((await gaps(admin, id)).find((g) => g.rule === "activity_pending_link")?.count).toBe(1);
    });

    it("locations: leaf locations with no allocation, until one is allocated there", async () => {
      const id = await newProject({ customer: "A developer" });
      const floor = await addFloor(id);
      expect((await gaps(admin, id, "locations")).map((g) => [g.rule, g.count, g.message, g.fix.search])).toEqual([
        ["location_no_allocations", 1, "1 location has no allocations", { allocations: "none" }],
      ]);
      const item = await addItem(id, complete);
      await admin.post(`/api/v1/projects/${id}/allocations`).send({ boqItemId: item.id, locationNodeId: floor.id, quantity: 5 }).expect(201);
      expect(await rules(admin, id, "locations")).toEqual([]);
    });

    it("baseline: closes once a baseline is saved", async () => {
      const id = await newProject({ customer: "A developer" });
      await db.query(`insert into activities (tenant_id, project_id, wbs, name, planned_start, planned_finish) select tenant_id, id, '1', 'Work', '2027-01-04', '2027-01-29' from projects where id = $1`, [id]);
      await admin.post(`/api/v1/projects/${id}/baselines`).send({ name: "Contract" }).expect(201);
      expect(await rules(admin, id)).not.toContain("no_baseline");
    });

    it("baseline without value: warns once allocations carry value the active baseline was frozen without, until a new baseline is saved", async () => {
      const id = await newProject({ customer: "A developer" });
      const activity = (
        await db.query(`insert into activities (tenant_id, project_id, wbs, name, planned_start, planned_finish) select tenant_id, id, '1', 'Work', '2027-01-04', '2027-01-29' from projects where id = $1 returning id`, [id])
      ).rows[0].id as string;
      await admin.post(`/api/v1/projects/${id}/baselines`).send({ name: "Baseline 1" }).expect(201);
      // Frozen with no value, but nothing carries value yet either: the missing rates and allocations are the gaps to fix first.
      expect(await rules(admin, id)).not.toContain("baseline_no_value");

      const item = await addItem(id, complete);
      expect(await rules(admin, id)).not.toContain("baseline_no_value");
      const alloc = (await admin.post(`/api/v1/projects/${id}/allocations`).send({ boqItemId: item.id, locationNodeId: (await addFloor(id)).id, quantity: 5 }).expect(201)).body as Item;
      await admin.put(`/api/v1/projects/${id}/activities/${activity}/allocations`).send({ allocationIds: [alloc.id] }).expect(200);
      const open = (await gaps(admin, id, "schedule")).find((g) => g.rule === "baseline_no_value");
      expect(open).toMatchObject({ severity: "warning", blocks: [], count: 1, message: "Baseline 1 has no value", fix: { path: "/schedule", search: {}, label: "Save a baseline" } });

      await admin.post(`/api/v1/projects/${id}/baselines`).send({ name: "Baseline 2" }).expect(201);
      expect(await rules(admin, id)).not.toContain("baseline_no_value");
    });

    it("calendar: warns when the project's schedule calendar has no holidays", async () => {
      const id = await newProject({ customer: "A developer" });
      expect(await rules(admin, id)).not.toContain("calendar_no_holidays");
      // Calendars are kept by the company (ADR 0014): add one with no holidays, pick it for the project, then put the company's back.
      const before = (await admin.get("/api/v1/settings").expect(200)).body as { overrides: { calendars?: unknown[] }; effective: { calendars: unknown[] } };
      const calendar = { key: "gaps_no_holidays", name: "No holidays", workdays: ["mon", "tue", "wed", "thu", "fri"], holidays: [] };
      await admin.patch("/api/v1/settings").send({ set: { calendars: [...before.effective.calendars, calendar] } }).expect(200);
      try {
        await admin.patch(`/api/v1/projects/${id}/settings`).send({ set: { scheduleCalendar: "gaps_no_holidays" } }).expect(200);
        expect((await gaps(admin, id, "schedule")).find((g) => g.rule === "calendar_no_holidays")).toMatchObject({
        severity: "warning",
        count: 1,
        message: "The working calendar has no holidays",
        });
        await admin.patch(`/api/v1/projects/${id}/settings`).send({ set: {}, reset: ["scheduleCalendar"] }).expect(200);
      } finally {
        const restore = before.overrides.calendars ? { set: { calendars: before.overrides.calendars } } : { set: {}, reset: ["calendars"] };
        await admin.patch("/api/v1/settings").send(restore).expect(200);
      }
    });
  });

  describe("the endpoint", () => {
    it("keeps the gaps of one area, and refuses an unknown area", async () => {
      const id = await newProject();
      await addFloor(id);
      expect(await rules(admin, id, "bills")).toEqual(["contract_no_customer"]);
      expect(await rules(admin, id, "locations")).toEqual(["location_no_allocations"]);
      expect(await rules(admin, id, "periods")).toEqual(["no_baseline"]);
      await admin.get(`/api/v1/projects/${id}/gaps?area=nowhere`).expect(400);
    });

    it("never tells a role that cannot see rates that rates are missing", async () => {
      const id = await newProject({ customer: "A developer" });
      await addItem(id, {});
      expect(await rules(admin, id)).toContain("boq_item_no_rate");
      const seen = await rules(planner, id);
      expect(seen).not.toContain("boq_item_no_rate");
      expect(seen).toContain("boq_item_no_quantity");
    });

    it("answers 404 for a project of another company and 403 for a project the person is not on", async () => {
      const id = await newProject();
      await other.get(`/api/v1/projects/${id}/gaps`).expect(404);
      const site = await loginAs(app, "site@navkar.demo");
      await site.get(`/api/v1/projects/${id}/gaps`).expect(403);
    });
  });

  describe("require", () => {
    it("refuses a blocked action with a 409 carrying the blocking gaps and a sentence for people", async () => {
      const id = await newProject();
      await addItem(id, { unit: "m3", quantity: 10 });
      const body = await refusal("admin@navkar.demo", id, "bill_create");
      expect(body).toEqual({
        code: DATA_GAPS_CONFLICT,
        action: "bill_create",
        message: "To create a running bill, first fix these: 1 BOQ item has no rate; 1 contract has no customer.",
        gaps: [expect.objectContaining({ rule: "boq_item_no_rate", count: 1 }), expect.objectContaining({ rule: "contract_no_customer", count: 1 })],
      });
    });

    it("lets an action through when no open gap blocks it, whatever the warnings", async () => {
      const id = await newProject({ customer: "A developer" });
      await addItem(id, { unit: "m3", quantity: 10 });
      await addFloor(id);
      expect(await refusal("admin@navkar.demo", id, "progress_record")).toBeNull();
      expect((await refusal("admin@navkar.demo", id, "baseline_save"))?.gaps.map((g) => g.rule)).toEqual(["boq_item_no_rate"]);
    });

    it("narrows to the BOQ items the action touches: progress on a complete item is not stopped by another item", async () => {
      const id = await newProject({ customer: "A developer" });
      const bad = await addItem(id, { quantity: 10, rate: 100 });
      const good = await addItem(id, complete);
      expect(await refusal("admin@navkar.demo", id, "progress_record", { boqItemIds: [good.id] })).toBeNull();
      expect(await refusal("admin@navkar.demo", id, "progress_record", { boqItemIds: [] })).toBeNull();
      expect((await refusal("admin@navkar.demo", id, "progress_record", { boqItemIds: [bad.id, good.id] }))?.gaps).toEqual([
        expect.objectContaining({ rule: "boq_item_no_unit", count: 1, message: "1 BOQ item has no unit" }),
      ]);
      expect((await refusal("admin@navkar.demo", id, "progress_record"))?.gaps.map((g) => g.rule)).toEqual(["boq_item_no_unit"]);
    });

    it("still applies to a role that cannot see the gap", async () => {
      const id = await newProject({ customer: "A developer" });
      await addItem(id, { unit: "m3", quantity: 10 });
      expect((await refusal("planner@navkar.demo", id, "boq_submit"))?.gaps.map((g) => g.rule)).toEqual(["boq_item_no_rate"]);
    });
  });
});
