import { type INestApplication } from "@nestjs/common";
import { DEFAULT_SETTINGS, type Settings } from "@pmis/shared";
import { Client } from "pg";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, dryRunImport, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface ProjectSettings {
  overrides: Partial<Settings>;
  inherited: Settings;
  effective: Settings;
}
interface HomeProject {
  id: string;
  aiFlags: number;
  health: string;
  plannedPercent: number | null;
  progressPercent: number;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Tenant and project settings (backlog B1, ADR 0010): tenant defaults, project overrides, and the screens that follow them. */
describe("settings", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let building: string;
  let road: string;
  // Project settings as seeded, put back after each test.
  let seeded: { id: string; settings: unknown }[];

  const projectSettings = async (id: string) => (await pm.get(`/api/v1/projects/${id}/settings`).expect(200)).body as ProjectSettings;
  const home = async () => (await admin.get("/api/v1/portfolio").expect(200)).body as { projects: HomeProject[] };

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    building = projects.find((p) => p.code === "WFR-01")!.id;
    road = projects.find((p) => p.code === "SH17-W")!.id;
    seeded = (await db.query(`select id, settings from projects where id in ($1, $2)`, [building, road])).rows;
  });
  // Other test files share the seeded tenant: every test leaves the settings as it found them.
  afterEach(async () => {
    await db.query(`update tenants set settings = '{}' where code = 'navkar'`);
    for (const p of seeded) await db.query(`update projects set settings = $2 where id = $1`, [p.id, p.settings]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("starts from the built-in defaults, and every project's settings come with the project", async () => {
    // The seeded building project sets one thing of its own: finishes are cost-loaded back-loaded (C6).
    const t = (await site.get("/api/v1/settings").expect(200)).body as { overrides: object; effective: Settings };
    expect(t.overrides).toEqual({});
    expect(t.effective).toMatchObject({ aiVarianceThresholdPts: 10, aiConfidenceThreshold: 0.75, period: { kind: "month", closeDay: "last" }, scheduleDateOrder: "day_first" });
    const p = (await site.get(`/api/v1/projects/${building}`).expect(200)).body as { settings: Settings };
    expect(p.settings).toEqual({ ...t.effective, costCurvesByCategory: { finishes: "back_loaded" } });
  });

  it("changes the AI variance threshold on one project only; the variance flag on that project follows it", async () => {
    const before = await home();
    const flags = (id: string, h: typeof before) => h.projects.find((p) => p.id === id)!.aiFlags;
    expect(flags(building, before)).toBeGreaterThan(0);

    const saved = (await pm.put(`/api/v1/projects/${building}/settings`).send({ aiVarianceThresholdPts: 100 }).expect(200)).body as ProjectSettings;
    expect(saved.effective.aiVarianceThresholdPts).toBe(100);
    expect(saved.inherited.aiVarianceThresholdPts).toBe(10);

    const after = await home();
    expect(flags(building, after)).toBe(0);
    expect(flags(road, after)).toBe(flags(road, before));
    expect((await projectSettings(road)).effective.aiVarianceThresholdPts).toBe(10);

    // A lower tenant default reaches the road project, but not the building project that overrides it.
    await admin.put("/api/v1/settings").send({ aiVarianceThresholdPts: 1 }).expect(200);
    const lowered = await home();
    expect(flags(road, lowered)).toBeGreaterThanOrEqual(flags(road, before));
    expect(flags(building, lowered)).toBe(0);
    expect((await projectSettings(road)).effective.aiVarianceThresholdPts).toBe(1);
  });

  it("applies the confidence threshold to new observations", async () => {
    await pm.put(`/api/v1/projects/${building}/settings`).send({ aiConfidenceThreshold: 0.95 }).expect(200);
    const alloc = (await db.query(`select id, location_node_id from allocations where project_id = $1 limit 1`, [building])).rows[0];
    const apiKey = (await admin.post("/api/v1/api-keys").send({ name: "Settings test" }).expect(201)).body as { id: string; key: string };
    const res = await request(app.getHttpServer())
      .post("/api/v1/observations")
      .set("authorization", `Bearer ${apiKey.key}`)
      .send({
        idempotencyKey: `settings-${Date.now()}`,
        projectId: building,
        locationNodeId: alloc.location_node_id,
        allocationId: alloc.id,
        estimatedPercent: 10,
        confidence: 0.9,
        modelName: "test",
        modelVersion: "1",
        capturedAt: new Date().toISOString(),
      });
    expect(res.status).toBe(201);
    expect(res.body.observation.status).toBe("pending_review");
    await db.query(`delete from observations where id = $1`, [res.body.observation.id]);
    await admin.delete(`/api/v1/api-keys/${apiKey.id}`).expect(204);
  });

  it("moves the close day from the next period on; periods already opened keep their dates", async () => {
    const list = async () =>
      (await pm.get(`/api/v1/projects/${building}/periods`).expect(200)).body as {
        next: { start: string; end: string };
        periods: { id: string; start: string; end: string; status: string }[];
      };
    const before = await list();
    await pm.put(`/api/v1/projects/${building}/settings`).send({ period: { kind: "month", closeDay: 25 } }).expect(200);
    const after = await list();
    expect(after.periods.map((p) => [p.id, p.start, p.end, p.status])).toEqual(before.periods.map((p) => [p.id, p.start, p.end, p.status]));
    const latestEnd = before.periods[0]!.end;
    expect(after.next.start).toBe(addDays(latestEnd, 1));
    expect(after.next.end).toBe(`${after.next.start.slice(0, 7)}-25`);

    // A changed behind-target threshold moves open periods only: a closed review keeps the threshold it closed with.
    await pm.put(`/api/v1/projects/${building}/settings`).send({ periodBehindThresholdPct: 90 }).expect(200);
    const closed = before.periods.find((p) => p.status === "closed")!;
    const open = before.periods.find((p) => p.status === "open")!;
    expect((await pm.get(`/api/v1/projects/${building}/periods/${closed.id}`).expect(200)).body.thresholdPct).toBe(10);
    expect((await pm.get(`/api/v1/projects/${building}/periods/${open.id}`).expect(200)).body.thresholdPct).toBe(90);
  });

  it("adds a variance reason that the period review offers, and retires reasons instead of removing them", async () => {
    const current = ((await admin.get("/api/v1/settings").expect(200)).body as { effective: Settings }).effective.varianceReasons;
    // Hindrance is on a seeded review: it can be retired, not removed.
    const removed = await admin.put("/api/v1/settings").send({ varianceReasons: current.slice(1) }).expect(400);
    expect(removed.body.message).toMatch(/SH17-W has reviews with the variance reason hindrance/);
    // A reason no review uses can be removed again, for example a typo.
    await admin.put("/api/v1/settings").send({ varianceReasons: [...current, { label: "Monsoon rian", active: true }] }).expect(200);
    const saved = (await admin
      .put("/api/v1/settings")
      .send({ varianceReasons: [...current.map((r) => (r.key === "design" ? { ...r, active: false } : r)), { label: "Monsoon rain", active: true }] })
      .expect(200)).body as { effective: Settings };
    expect(saved.effective.varianceReasons.at(-1)).toEqual({ key: "monsoon_rain", label: "Monsoon rain", active: true });

    const periods = (await pm.get(`/api/v1/projects/${road}/periods`).expect(200)).body as { periods: { id: string; status: string }[] };
    const closed = periods.periods.find((p) => p.status === "closed")!;
    const review = (await pm.get(`/api/v1/projects/${road}/periods/${closed.id}`).expect(200)).body as {
      reasons: Settings["varianceReasons"];
      rows: { allocationId: string; behind: boolean; reason: string | null }[];
    };
    expect(review.reasons.find((r) => r.key === "monsoon_rain")).toMatchObject({ label: "Monsoon rain", active: true });
    expect(review.reasons.find((r) => r.key === "design")).toMatchObject({ active: false });

    const row = review.rows.find((r) => r.behind && !r.reason)!;
    const owner = (await db.query(`select id from identities where email = 'site@navkar.demo'`)).rows[0].id;
    const body = { recoveryAction: "Cover the stretch and pump out water", ownerId: owner, dueDate: siteDay(7) };
    const url = `/api/v1/projects/${road}/periods/${closed.id}/variances/${row.allocationId}`;
    await pm.put(url).send({ ...body, reason: "design" }).expect(400);
    await pm.put(url).send({ ...body, reason: "monsoon_rain" }).expect(200);
    await db.query(`update period_snapshots set reason = null, recovery_action = null, task_id = null where period_id = $1 and allocation_id = $2`, [closed.id, row.allocationId]);
  });

  it("reads month-first text dates in a schedule import once the setting says so, and shows how each was read", async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Plan");
    ws.addRow(["WBS", "Activity", "Start", "Finish"]);
    ws.addRow(["S1", "Mobilise", "10/21/2026", "11/03/2026"]);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const check = () => dryRunImport(pm, `/projects/${building}/imports/activity`, file, "us.xlsx");

    const dayFirst = await check();
    expect(dayFirst.batch.counts.error).toBe(1);
    expect(dayFirst.rows[0]!.issues[0]).toMatchObject({ field: "plannedStart", column: 2, message: 'Planned start "10/21/2026" is not a date. Use a date like 21-10-2026.' });

    await admin.put("/api/v1/settings").send({ scheduleDateOrder: "month_first" }).expect(200);
    const monthFirst = await check();
    expect(monthFirst.batch.counts).toMatchObject({ error: 0, create: 1 });
    // The file's text shows on the mapping step; the check shows the date it was read as.
    expect(monthFirst.analysis.sample[0]).toEqual(["S1", "Mobilise", "10/21/2026", "11/03/2026"]);
    expect(monthFirst.rows[0]!.values).toMatchObject({ plannedStart: "2026-10-21", plannedFinish: "2026-11-03" });
  });

  it("checks the settings as a whole, keeping every project consistent", async () => {
    const bad = await pm.put(`/api/v1/projects/${building}/settings`).send({ statusDelayedPts: 20 }).expect(400);
    expect(bad.body.message).toMatch(/critical threshold must be more than the delayed/);
    await pm.put(`/api/v1/projects/${building}/settings`).send({ colour: "red" }).expect(400);
    await pm.put(`/api/v1/projects/${building}/settings`).send({ period: { kind: "week", closeDay: 25 } }).expect(400);

    // A tenant change that would break a project's own override is refused, naming the project.
    await pm.put(`/api/v1/projects/${building}/settings`).send({ statusCriticalPts: 8 }).expect(200);
    const clash = await admin.put("/api/v1/settings").send({ statusDelayedPts: 9, statusCriticalPts: 20 }).expect(400);
    expect(clash.body.message).toMatch(/WFR-01/);
  });

  it("follows the project status thresholds", async () => {
    const p = (await home()).projects.find((x) => x.id === building)!;
    const gap = p.plannedPercent! - p.progressPercent;
    expect(gap).toBeGreaterThan(0.5);
    await pm.put(`/api/v1/projects/${building}/settings`).send({ statusDelayedPts: 99, statusCriticalPts: 100 }).expect(200);
    expect((await home()).projects.find((x) => x.id === building)!.health).toBe("on_track");
    await pm.put(`/api/v1/projects/${building}/settings`).send({ statusDelayedPts: 0, statusCriticalPts: gap / 2 }).expect(200);
    expect((await home()).projects.find((x) => x.id === building)!.health).toBe("critical");
  });

  it("patches only the settings named, so two people changing different settings at once keep both changes", async () => {
    const calendar = { key: "seven_day", name: "Seven-day week", workdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], holidays: [] };
    const reasons = [...DEFAULT_SETTINGS.varianceReasons, { label: "Monsoon", active: true }];
    // Both screens loaded the settings before either saved; each sends only its own change.
    const [a, b, c] = await Promise.all([
      admin.patch("/api/v1/settings").send({ set: { calendars: [...DEFAULT_SETTINGS.calendars, calendar] } }),
      admin.patch("/api/v1/settings").send({ set: { varianceReasons: reasons } }),
      admin.patch("/api/v1/settings").send({ set: { aiVarianceThresholdPts: 6 } }),
    ]);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    const t = (await admin.get("/api/v1/settings").expect(200)).body as { overrides: Partial<Settings> };
    expect(t.overrides.calendars?.map((x) => x.key)).toContain("seven_day");
    expect(t.overrides.varianceReasons?.find((r) => r.label === "Monsoon")?.key).toBe("monsoon");
    expect(t.overrides.aiVarianceThresholdPts).toBe(6);

    // Reset makes a setting follow the level above again and leaves the rest alone.
    const reset = (await admin.patch("/api/v1/settings").send({ reset: ["aiVarianceThresholdPts"] }).expect(200)).body as { overrides: Partial<Settings>; effective: Settings };
    expect(reset.overrides.aiVarianceThresholdPts).toBeUndefined();
    expect(reset.effective.aiVarianceThresholdPts).toBe(DEFAULT_SETTINGS.aiVarianceThresholdPts);
    expect(reset.overrides.calendars?.map((x) => x.key)).toContain("seven_day");

    // The same on a project: the seeded override of its own stays.
    await Promise.all([
      pm.patch(`/api/v1/projects/${building}/settings`).send({ set: { scheduleCalendar: "seven_day" } }).expect(200),
      pm.patch(`/api/v1/projects/${building}/settings`).send({ set: { statusDelayedPts: 3 } }).expect(200),
    ]);
    expect((await projectSettings(building)).overrides).toEqual({ costCurvesByCategory: { finishes: "back_loaded" }, scheduleCalendar: "seven_day", statusDelayedPts: 3 });
    // The company calendar cannot go while a project uses it: the result is still checked whole.
    const inUse = await admin.patch("/api/v1/settings").send({ reset: ["calendars"] }).expect(400);
    expect(inUse.body.message).toMatch(/WFR-01/);
    await pm.patch(`/api/v1/projects/${building}/settings`).send({ reset: ["scheduleCalendar", "statusDelayedPts"] }).expect(200);
    expect((await projectSettings(building)).overrides).toEqual({ costCurvesByCategory: { finishes: "back_loaded" } });
  });

  it("saves settings while other work of the company is being written: the tenant lock does not wait for it", async () => {
    // Another person's long import holds its new rows' tenant reference (a key share lock on the tenant row) until it
    // commits; a settings save must not queue behind it, nor behind every write that follows.
    const busy = new Client({ connectionString: process.env.DATABASE_URL });
    await busy.connect();
    try {
      await busy.query("begin");
      await busy.query(`insert into audit_log (tenant_id, action, entity_type, entity_id, source) select id, 'probe', 'tenant', id, 'ui' from tenants where code = 'navkar'`);
      const started = Date.now();
      const patched = admin.patch("/api/v1/settings").send({ set: { aiVarianceThresholdPts: 7 } }).timeout(5_000);
      await expect(patched).resolves.toMatchObject({ status: 200 });
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      await busy.query("rollback");
      await busy.end();
    }
  });

  it("refuses a patch that is inconsistent, ambiguous or not allowed", async () => {
    const bad = await pm.patch(`/api/v1/projects/${building}/settings`).send({ set: { statusDelayedPts: 20 } }).expect(400);
    expect(bad.body.message).toMatch(/critical threshold must be more than the delayed/);
    await pm.patch(`/api/v1/projects/${building}/settings`).send({ set: { aiVarianceThresholdPts: 5 }, reset: ["aiVarianceThresholdPts"] }).expect(400);
    await pm.patch(`/api/v1/projects/${building}/settings`).send({ reset: ["colour"] }).expect(400);
    await pm.patch(`/api/v1/projects/${building}/settings`).send({ set: { calendars: DEFAULT_SETTINGS.calendars } }).expect(400);
    await pm.patch(`/api/v1/projects/${building}/settings`).send({ aiVarianceThresholdPts: 5 }).expect(400);
    await pm.patch("/api/v1/settings").send({ set: { aiVarianceThresholdPts: 5 } }).expect(403);
    await site.patch(`/api/v1/projects/${building}/settings`).send({ set: { aiVarianceThresholdPts: 5 } }).expect(403);
    await other.patch(`/api/v1/projects/${building}/settings`).send({ set: { aiVarianceThresholdPts: 5 } }).expect(404);
    expect((await projectSettings(building)).overrides).toEqual({ costCurvesByCategory: { finishes: "back_loaded" } });
  });

  it("lets admins change tenant settings and project managers change project settings, and audits every change", async () => {
    await pm.put("/api/v1/settings").send({ aiVarianceThresholdPts: 5 }).expect(403);
    await site.put(`/api/v1/projects/${building}/settings`).send({ aiVarianceThresholdPts: 5 }).expect(403);
    await other.get(`/api/v1/projects/${building}/settings`).expect(404);
    await other.put(`/api/v1/projects/${building}/settings`).send({ aiVarianceThresholdPts: 5 }).expect(404);

    await admin.put("/api/v1/settings").send({ aiVarianceThresholdPts: 12 }).expect(200);
    await pm.put(`/api/v1/projects/${building}/settings`).send({ aiVarianceThresholdPts: 7 }).expect(200);
    // The other tenant still sees the defaults.
    expect(((await other.get("/api/v1/settings").expect(200)).body as { effective: Settings }).effective.aiVarianceThresholdPts).toBe(10);

    const audit = await db.query(`select entity_type, before, after from audit_log where action = 'update_settings' and tenant_id = (select id from tenants where code = 'navkar') order by at desc limit 2`);
    expect(audit.rows).toEqual([
      { entity_type: "project", before: { costCurvesByCategory: { finishes: "back_loaded" } }, after: { aiVarianceThresholdPts: 7 } },
      { entity_type: "tenant", before: {}, after: { aiVarianceThresholdPts: 12 } },
    ]);
  });
});
