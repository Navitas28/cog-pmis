import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteDay, siteToday } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface PeriodItem {
  id: string;
  start: string;
  end: string;
  status: "open" | "closed";
  summary: { planValue: number; targetValue: number; achievedValue: number; behind: number };
}
interface PeriodList {
  kind: string;
  next: { start: string; end: string; canOpen: boolean; blockedBy: string | null };
  periods: PeriodItem[];
}
interface ReviewRow {
  allocationId: string;
  itemCode: string;
  locationName: string;
  allocated: number;
  plan: number;
  carriedOver: number;
  target: number;
  targetSet: boolean;
  achieved: number;
  cumulative: number;
  measured: number | null;
  behind: boolean;
  reason: string | null;
  recoveryAction: string | null;
  task: { id: string; status: string; assigneeName: string | null; dueDate: string } | null;
}
interface Review {
  period: PeriodItem;
  rows: ReviewRow[];
  activities: { wbs: string; donePercent: number | null; measuredPercent: number | null }[];
  carriedActions: { id: string; title: string; status: string; allocationId: string }[];
}


/** Period review (domain model 12.6) on the seeded demo projects: target, close, variance review and recovery tasks. */
describe("period review", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let building: string;
  let road: string;
  let siteIdentity: string;

  const list = async (projectId: string) => (await pm.get(`/api/v1/projects/${projectId}/periods`).expect(200)).body as PeriodList;
  const review = async (projectId: string, periodId: string, agent = pm) => (await agent.get(`/api/v1/projects/${projectId}/periods/${periodId}`).expect(200)).body as Review;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    building = projects.find((p) => p.code === "WFR-01")!.id;
    road = projects.find((p) => p.code === "SH17-W")!.id;
    siteIdentity = (await db.query(`select id from identities where email = 'site@navkar.demo'`)).rows[0].id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("seeds a closed period with a reviewed variance and the last period open, ready to close", async () => {
    for (const projectId of [building, road]) {
      const l = await list(projectId);
      expect(l.kind).toBe("month");
      expect(l.periods.map((p) => p.status)).toEqual(["open", "closed"]);
      const closed = await review(projectId, l.periods[1]!.id);
      expect(closed.rows.some((r) => r.behind && r.reason && r.task)).toBe(true);
      // Its snapshot froze measured quantities from the measurement book and a row per activity (C7).
      expect(closed.rows.some((r) => (r.measured ?? 0) > 0)).toBe(true);
      expect(closed.activities.some((a) => (a.donePercent ?? 0) > 0 && (a.measuredPercent ?? 0) > 0)).toBe(true);
      // The open period ended before today, so the next one cannot open until it is closed.
      expect(l.periods[0]!.end < siteToday()).toBe(true);
      expect(l.next.canOpen).toBe(false);
    }
  });

  it("shows live achieved figures for an open period: the entries dated inside it", async () => {
    const open = (await list(building)).periods[0]!;
    const r = await review(building, open.id);
    const sums = await db.query(
      `select allocation_id, sum(quantity) as q from progress_entries where project_id = $1 and work_date between $2 and $3 group by 1`,
      [building, open.start, open.end],
    );
    expect(sums.rows.length).toBeGreaterThan(0);
    for (const s of sums.rows) {
      const row = r.rows.find((x) => x.allocationId === s.allocation_id)!;
      expect(row.achieved).toBeCloseTo(Number(s.q), 3);
    }
    expect(r.rows.some((x) => x.targetSet && x.target > 0)).toBe(true);
  });

  it("lets the project manager adjust a target, within the work left at period start", async () => {
    const open = (await list(building)).periods[0]!;
    const row = (await review(building, open.id)).rows.find((x) => x.targetSet && x.target > 1)!;
    const left = row.allocated - (row.cumulative - row.achieved);

    await site.put(`/api/v1/projects/${building}/periods/${open.id}/targets`).send({ targets: [{ allocationId: row.allocationId, targetQuantity: 1 }] }).expect(403);
    await pm.put(`/api/v1/projects/${building}/periods/${open.id}/targets`).send({ targets: [{ allocationId: row.allocationId, targetQuantity: left + 1 }] }).expect(400);
    await pm.put(`/api/v1/projects/${building}/periods/${open.id}/targets`).send({ targets: [{ allocationId: row.allocationId, targetQuantity: 1 }] }).expect(200);
    const after = (await review(building, open.id)).rows.find((x) => x.allocationId === row.allocationId)!;
    expect(after.target).toBe(1);
    // Plan is never edited by a target change.
    expect(after.plan).toBeCloseTo(row.plan, 6);
  });

  it("closes a period into a frozen snapshot that later progress does not change", async () => {
    const open = (await list(building)).periods[0]!;
    const live = await review(building, open.id);
    await site.post(`/api/v1/projects/${building}/periods/${open.id}/close`).expect(403);
    await pm.post(`/api/v1/projects/${building}/periods/${open.id}/close`).expect(201);
    await pm.post(`/api/v1/projects/${building}/periods/${open.id}/close`).expect(409);

    const closed = await review(building, open.id);
    expect(closed.period.status).toBe("closed");
    expect(closed.rows.map((r) => [r.allocationId, r.plan, r.target, r.achieved])).toEqual(live.rows.map((r) => [r.allocationId, r.plan, r.target, r.achieved]));

    // Late entry dated inside the closed period: live figures would move, the snapshot does not. The seed's work goes on
    // to today, so later in the month every allocation worked in the period may be done: then the late entry is a
    // correction down, which moves the live figures just the same.
    const open_ = await db.query(
      `select a.id from allocations a where a.project_id = $1 and a.quantity - coalesce((select sum(quantity) from progress_entries pe where pe.allocation_id = a.id), 0) > 0.01`,
      [building],
    );
    const notDone = new Set(open_.rows.map((r) => r.id as string));
    const worked = closed.rows.filter((r) => r.achieved > 0);
    const row = worked.find((r) => notDone.has(r.allocationId)) ?? worked[0]!;
    const more = notDone.has(row.allocationId);
    await pm
      .post(`/api/v1/projects/${building}/progress-entries`)
      .send({
        mode: "allocations",
        workDate: open.end,
        ...(more ? {} : { note: "Late correction of the closed month" }),
        entries: [{ allocationId: row.allocationId, quantity: more ? 0.01 : -0.01 }],
      })
      .expect(201);
    expect((await review(building, open.id)).rows.find((r) => r.allocationId === row.allocationId)!.achieved).toBe(row.achieved);

    // Targets of a closed period are frozen too.
    await pm.put(`/api/v1/projects/${building}/periods/${open.id}/targets`).send({ targets: [{ allocationId: row.allocationId, targetQuantity: 0 }] }).expect(409);
    // And the database refuses to change frozen values.
    await expect(db.query(`update period_snapshots set achieved_quantity = 0 where period_id = $1`, [open.id])).rejects.toThrow(/frozen/);
  });

  it("opens the next period with targets proposed from the plan, one open period at a time", async () => {
    const before = await list(building);
    expect(before.next.canOpen).toBe(true);
    await site.post(`/api/v1/projects/${building}/periods`).send({}).expect(403);
    const created = (await pm.post(`/api/v1/projects/${building}/periods`).send({}).expect(201)).body as PeriodItem;
    expect(created).toMatchObject({ start: before.next.start, end: before.next.end, status: "open" });
    expect(created.start <= siteToday() && siteToday() <= created.end).toBe(true);
    await pm.post(`/api/v1/projects/${building}/periods`).send({}).expect(409);

    const r = await review(building, created.id);
    const targeted = r.rows.filter((x) => x.targetSet);
    expect(targeted.length).toBeGreaterThan(0);
    for (const x of targeted) {
      // The plan for the period plus work carried over into it, within the work left.
      expect(x.target).toBeLessThanOrEqual(x.plan + x.carriedOver + 1e-3);
      expect(x.target).toBeLessThanOrEqual(x.allocated - (x.cumulative - x.achieved) + 1e-3);
    }
    // The current period cannot close before its last day.
    const res = await pm.post(`/api/v1/projects/${building}/periods/${created.id}/close`).expect(409);
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    const after = new Date(Date.parse(`${created.end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(res.body.message).toBe(`This period runs until ${day(created.end)}. It can be closed from ${day(after)}, so its snapshot holds all of its work.`);
    expect((await review(building, created.id)).period.status).toBe("open");
  });

  it("records a reason and recovery action on an item behind target, which becomes a task for its owner", async () => {
    const l = await list(road);
    const open = l.periods[0]!;
    await pm.post(`/api/v1/projects/${road}/periods/${open.id}/close`).expect(201);
    const r = await review(road, open.id);
    const behind = r.rows.find((x) => x.behind && !x.reason)!;
    const fine = r.rows.find((x) => !x.behind)!;
    expect(behind).toBeTruthy();
    const due = siteDay(7);
    const body = { reason: "hindrance", recoveryAction: "Add a second paver shift", ownerId: siteIdentity, dueDate: due };
    const url = (a: string) => `/api/v1/projects/${road}/periods/${open.id}/variances/${a}`;

    await site.put(url(behind.allocationId)).send(body).expect(403);
    await pm.put(url(fine.allocationId)).send(body).expect(400);
    const otherOwner = (await db.query(`select id from identities where email = 'owner@otherco.demo'`)).rows[0].id;
    await pm.put(url(behind.allocationId)).send({ ...body, ownerId: otherOwner }).expect(400);
    await pm.put(url(behind.allocationId)).send({ ...body, reason: "weather" }).expect(400);
    await pm.put(url(behind.allocationId)).send(body).expect(200);

    const row = (await review(road, open.id)).rows.find((x) => x.allocationId === behind.allocationId)!;
    expect(row).toMatchObject({ reason: "hindrance", recoveryAction: "Add a second paver shift" });
    expect(row.task).toMatchObject({ status: "open", assigneeName: "Ravi Kumar", dueDate: due });

    // Editing the review updates the same task.
    await pm.put(url(behind.allocationId)).send({ ...body, recoveryAction: "Add a second paver shift and night work" }).expect(200);
    const again = (await review(road, open.id)).rows.find((x) => x.allocationId === behind.allocationId)!;
    expect(again.task!.id).toBe(row.task!.id);

    // The owner sees it in their tasks and closes it.
    const mine = (await site.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as { id: string; title: string; projectId: string }[];
    expect(mine.find((t) => t.id === row.task!.id)?.title).toMatch(/second paver shift and night work/);
    await pm.get("/api/v1/tasks?scope=mine&status=open").expect(200);
    await other.patch(`/api/v1/tasks/${row.task!.id}`).send({ status: "done" }).expect(404);
    await site.patch(`/api/v1/tasks/${row.task!.id}`).send({ status: "done" }).expect(200);
    expect(((await site.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as { id: string }[]).some((t) => t.id === row.task!.id)).toBe(false);
  });

  it("carries the recovery actions of the previous period into the next review", async () => {
    const l = await list(road);
    const created = (await pm.post(`/api/v1/projects/${road}/periods`).send({}).expect(201)).body as PeriodItem;
    expect(created.start).toBe(l.next.start);
    const r = await review(road, created.id);
    expect(r.carriedActions.length).toBeGreaterThan(0);
    expect(r.carriedActions.some((a) => a.status === "done")).toBe(true);
    // The seeded overdue action from two periods back is still open, so it is still checked.
    const older = await db.query(`select t.id from tasks t join periods p on p.id = t.period_id where t.project_id = $1 and t.status = 'open' and p.start_date < $2`, [road, l.periods[0]!.start]);
    expect(older.rows.length).toBeGreaterThan(0);
    for (const t of older.rows) expect(r.carriedActions.map((a) => a.id)).toContain(t.id);
  });

  it("starts reviews from a chosen past period on a project without periods", async () => {
    const proj = (await pm.post("/api/v1/projects").send({ code: `PR-${Date.now().toString(36)}`, name: "Period start check", vertical: "building" }).expect(201)).body as { id: string };
    expect((await list(proj.id)).next).toMatchObject({ canOpen: true });
    await pm.post(`/api/v1/projects/${proj.id}/periods`).send({ startDate: siteDay(40) }).expect(400);
    const p = (await pm.post(`/api/v1/projects/${proj.id}/periods`).send({ startDate: "2026-09-17" }).expect(201)).body as PeriodItem;
    expect(p).toMatchObject({ start: "2026-09-01", end: "2026-09-30" });
    // Later periods follow on; the start date only applies to the first.
    await pm.post(`/api/v1/projects/${proj.id}/periods/${p.id}/close`).expect(201);
    const second = (await pm.post(`/api/v1/projects/${proj.id}/periods`).send({ startDate: "2026-01-01" }).expect(201)).body as PeriodItem;
    expect(second.start).toBe("2026-10-01");
    await db.query(`delete from projects where id = $1`, [proj.id]);
  });

  it("keeps an open period's plan on the baseline it opened with", async () => {
    const open = (await list(building)).periods.find((p) => p.status === "open")!;
    const before = await review(building, open.id);
    // A new, empty baseline becomes active: the open period's plan must not move.
    const b = await db.query(`select tenant_id from projects where id = $1`, [building]);
    await db.query(`update baselines set active = false where project_id = $1`, [building]);
    const nb = await db.query(`insert into baselines (tenant_id, project_id, name, active) values ($1, $2, 'Empty check', true) returning id`, [b.rows[0].tenant_id, building]);
    try {
      const after = await review(building, open.id);
      expect(after.rows.map((r) => [r.allocationId, r.plan])).toEqual(before.rows.map((r) => [r.allocationId, r.plan]));
    } finally {
      await db.query(`delete from baselines where id = $1`, [nb.rows[0].id]);
      await db.query(`update baselines set active = true where project_id = $1 and name = 'Contract baseline'`, [building]);
    }
  });

  it("refuses to delete an allocation that is part of a closed period", async () => {
    const closed = (await list(road)).periods.find((p) => p.status === "closed")!;
    const row = (await review(road, closed.id)).rows[0]!;
    const res = await pm.delete(`/api/v1/projects/${road}/allocations/${row.allocationId}`);
    expect(res.status).toBe(409);
    // The database refuses it too: a closed period's snapshots keep their allocation (other references, such as
    // measurements, may refuse first, so the key itself is checked).
    await expect(db.query(`delete from allocations where id = $1`, [row.allocationId])).rejects.toThrow(/violates foreign key constraint/);
    const keys = await db.query(
      `select confdeltype from pg_constraint where conrelid = 'period_snapshots'::regclass and confrelid = 'allocations'::regclass and contype = 'f'`,
    );
    expect(keys.rows.map((k) => k.confdeltype)).toEqual(["a"]);
  });

  it("keeps periods inside the tenant", async () => {
    const l = await list(building);
    await other.get(`/api/v1/projects/${building}/periods`).expect(404);
    await other.get(`/api/v1/projects/${building}/periods/${l.periods[0]!.id}`).expect(404);
    await pm.get(`/api/v1/projects/${road}/periods/${l.periods[0]!.id}`).expect(404);
  });
});
