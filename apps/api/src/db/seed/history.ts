/**
 * Generates realistic history for a seeded project: activities, baseline, weekly progress entries and cash paid out.
 * Actual progress follows the plan shifted by a per-activity delay, so the demo shows slippage.
 */
import { eq, sql } from "drizzle-orm";
import * as s from "../schema";
import { freezeBaseline } from "../../schedule/baseline";
import type { DependencyKind } from "../../schedule/schedule-calc";
import { addDays, day, DEMO_TIMEZONE, iso, linearFraction, q, rng, type SeedCtx, todayUtc, type Tx } from "./helpers";
import { DEFAULT_SETTINGS, getPack, scheduleCalendarOf, type StageDef, stagesFor } from "@pmis/shared";
import { effectiveTarget, periodContaining, reviewStatus } from "../../periods/period-math";
import { closePeriod, openPeriod, snapshotFigures } from "../../periods/periods";
import { sampleObservations } from "../../observations/sample";

export interface AllocSeed {
  id: string;
  quantity: number;
  rate: number;
  stages?: StageDef[];
  fromChainage?: number;
  toChainage?: number;
  side?: string;
}

export interface ActivitySeed {
  wbs: string;
  name: string;
  parentWbs?: string;
  start?: Date;
  finish?: Date;
  allocs?: AllocSeed[];
  /** Days actual work lags the plan. Negative means ahead. */
  delayDays?: number;
  /** Actual pace relative to plan, 1 = same duration. */
  paceFactor?: number;
  owner?: string;
  /** Predecessors by WBS code; finish-to-start without lag unless given. Lag in working days. */
  after?: { wbs: string; kind?: DependencyKind; lag?: number }[];
  /** Day a milestone (start and finish on one day, no linked work) was reached. Linked work takes its dates from progress. */
  reached?: Date;
}

export async function seedSchedule(tx: Tx, ctx: SeedCtx, projectId: string, acts: ActivitySeed[]) {
  const ids = new Map<string, string>();
  let sort = 0;
  for (const a of acts) {
    const isSummary = !a.start;
    const [row] = await tx
      .insert(s.activities)
      .values({
        tenantId: ctx.tenantId,
        projectId,
        parentId: a.parentWbs ? ids.get(a.parentWbs) ?? null : null,
        wbs: a.wbs,
        name: a.name,
        sort: sort++,
        isSummary,
        plannedStart: a.start ? iso(a.start) : null,
        plannedFinish: a.finish ? iso(a.finish) : null,
        actualStart: a.reached ? iso(a.reached) : null,
        actualFinish: a.reached ? iso(a.reached) : null,
        ownerName: a.owner ?? null,
      })
      .returning({ id: s.activities.id });
    ids.set(a.wbs, row!.id);
    if (a.allocs?.length) {
      await tx.insert(s.activityAllocations).values(a.allocs.map((al) => ({ activityId: row!.id, allocationId: al.id, tenantId: ctx.tenantId })));
    }
  }
  // Summary dates span their children.
  for (const a of acts.filter((x) => !x.start)) {
    const kids = acts.filter((k) => k.wbs.startsWith(`${a.wbs}.`) && k.start);
    if (!kids.length) continue;
    const start = new Date(Math.min(...kids.map((k) => k.start!.getTime())));
    const finish = new Date(Math.max(...kids.map((k) => k.finish!.getTime())));
    await tx.update(s.activities).set({ plannedStart: iso(start), plannedFinish: iso(finish) }).where(sqlId(ids.get(a.wbs)!));
  }
  const deps = acts.flatMap((a) =>
    (a.after ?? []).map((p) => ({ predecessorId: ids.get(p.wbs)!, successorId: ids.get(a.wbs)!, kind: p.kind ?? "fs", lagDays: p.lag ?? 0, tenantId: ctx.tenantId })),
  );
  if (deps.length) await tx.insert(s.activityDependencies).values(deps);
  await freezeBaseline(tx, ctx.tenantId, projectId, ctx.actorId, "Contract baseline");
  return ids;
}

const sqlId = (id: string) => eq(s.activities.id, id);

/**
 * Weekly progress entries up to today, following each activity's plan shifted by its delay, and monthly cash
 * paid out. Activity actual dates follow from these entries (ADR 0014).
 */
export async function seedProgress(tx: Tx, ctx: SeedCtx, projectId: string, acts: ActivitySeed[], seed: number, costFactor = 0.82) {
  const today = todayUtc();
  const rand = rng(seed);
  const entries: (typeof s.progressEntries.$inferInsert)[] = [];
  const valueByMonth = new Map<string, number>();

  for (const a of acts) {
    if (!a.start || !a.finish || !a.allocs?.length) continue;
    const delay = (a.delayDays ?? 0) * day;
    const pace = a.paceFactor ?? 1;
    const aStart = new Date(a.start.getTime() + delay);
    const aFinish = new Date(aStart.getTime() + (a.finish.getTime() - a.start.getTime()) * pace);
    if (aStart > today) continue;

    for (const al of a.allocs) {
      let prev = 0;
      for (let d = addDays(aStart, 6); ; d = addDays(d, 7)) {
        const on = d > today ? today : d;
        const frac = linearFraction(aStart, aFinish, on);
        // Small noise so curves are not perfectly straight; never exceed 100%.
        const noisy = frac >= 1 ? 1 : Math.min(1, Math.max(prev, frac * (0.92 + rand() * 0.12)));
        const delta = (noisy - prev) * al.quantity;
        if (delta > 0.0005) {
          const stage = al.stages ? stageAt(al.stages, noisy) : null;
          const range =
            al.fromChainage !== undefined && al.toChainage !== undefined
              ? {
                  fromChainage: q(al.fromChainage + (al.toChainage - al.fromChainage) * prev),
                  toChainage: q(al.fromChainage + (al.toChainage - al.fromChainage) * noisy),
                  side: al.side ?? "both",
                }
              : {};
          entries.push({
            tenantId: ctx.tenantId,
            projectId,
            allocationId: al.id,
            // Rounded cumulative less rounded previous, so a finished allocation sums to exactly its quantity.
            quantity: q(Number(q(noisy * al.quantity)) - Number(q(prev * al.quantity))),
            stage,
            ...range,
            workDate: iso(on),
            source: "manual",
            createdBy: ctx.actorId,
          });
          const month = iso(on).slice(0, 7);
          valueByMonth.set(month, (valueByMonth.get(month) ?? 0) + delta * al.rate);
          prev = noisy;
        }
        if (on >= today || noisy >= 1) break;
      }
    }
  }
  for (let i = 0; i < entries.length; i += 500) await tx.insert(s.progressEntries).values(entries.slice(i, i + 500));

  // Outflow: vendor and own costs run at costFactor of the work value (82% unless given), invoiced at the end of the
  // month and paid 30 days later. Inflow comes from
  // running bills and their receipts (billing.ts).
  const cash: (typeof s.cashTransactions.$inferInsert)[] = [];
  for (const [month, value] of [...valueByMonth.entries()].sort()) {
    const monthEnd = addDays(new Date(`${month}-01T00:00:00Z`), 31);
    monthEnd.setUTCDate(0);
    // The month still running is billed up to today, so its work is never counted without its cost.
      const billDate = monthEnd > today ? today : monthEnd;
    const add = (direction: string, basis: string, amount: number, date: Date, reference: string) => {
      if (date <= today) cash.push({ tenantId: ctx.tenantId, projectId, direction, basis, amount: amount.toFixed(2), txnDate: iso(date), reference });
    };
    add("out", "invoiced", value * costFactor, billDate, `VI-${month}`);
    add("out", "paid", value * costFactor, addDays(billDate, 30), `VP-${month}`);
  }
  if (cash.length) await tx.insert(s.cashTransactions).values(cash);
}

function stageAt(stages: StageDef[], fraction: number): string {
  let acc = 0;
  for (const st of stages) {
    acc += st.weight;
    if (fraction <= acc + 1e-9) return st.key;
  }
  return stages[stages.length - 1]!.key;
}

/**
 * A few Photon observations from the last day, made by the sample generator, so the review queue and the
 * reported vs AI variance have something to show. Most agree with the site; some see clearly less.
 */
export async function seedObservations(tx: Tx, ctx: SeedCtx, projectId: string, vertical: string, seed: number) {
  const res = await tx.execute(sql`
    select a.id, a.location_node_id, a.quantity, a.layer, a.from_chainage, a.to_chainage, b.category,
           coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
    from allocations a join boq_items b on b.id = a.boq_item_id
    where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
    order by a.id
  `);
  const pack = getPack(vertical);
  const inputs = sampleObservations({
    projectId,
    count: 8,
    now: new Date(),
    timeZone: DEMO_TIMEZONE,
    seed,
    allocations: (res.rows as Record<string, unknown>[])
      // In-progress work: started and not finished, where a second opinion is most useful.
      .filter((r) => Number(r.done) > 0 && Number(r.done) < Number(r.quantity))
      .map((r) => ({
        id: String(r.id),
        locationNodeId: String(r.location_node_id),
        quantity: Number(r.quantity),
        reported: Number(r.done),
        stages: stagesFor(pack, (r.category as string) ?? null),
        layer: (r.layer as string) ?? null,
        fromChainage: r.from_chainage === null ? null : Number(r.from_chainage),
        toChainage: r.to_chainage === null ? null : Number(r.to_chainage),
      })),
  });
  if (!inputs.length) return;
  await tx.insert(s.observations).values(
    inputs.map((o) => ({
      tenantId: ctx.tenantId,
      projectId,
      idempotencyKey: o.idempotencyKey,
      locationNodeId: o.locationNodeId,
      allocationId: o.allocationId,
      stage: o.stage ?? null,
      estimatedPercent: String(o.estimatedPercent),
      fromChainage: o.fromChainage === undefined ? null : String(o.fromChainage),
      toChainage: o.toChainage === undefined ? null : String(o.toChainage),
      layer: o.layer ?? null,
      confidence: String(o.confidence),
      modelName: o.modelName,
      modelVersion: o.modelVersion,
      captureDeviceId: o.captureDeviceId ?? null,
      capturedAt: new Date(o.capturedAt),
      processedAt: o.processedAt ? new Date(o.processedAt) : null,
      evidence: o.evidence,
      note: o.note ?? null,
      status: o.confidence >= DEFAULT_SETTINGS.aiConfidenceThreshold ? "shown" : "pending_review",
    })),
  );
  await placeObservations(tx, ctx, projectId);
}

/**
 * Two Photon observations at the edge of the reported work on one road layer, that disagree with the site (ADR 0006
 * revision 2): the last 250 m the site reported as done looks not done, and the next 250 m, not reported yet, looks
 * done. Accepting them removes and adds coverage on the map. On work no other observation covers, so none is out of date.
 */
export async function seedRangeObservations(tx: Tx, ctx: SeedCtx, projectId: string) {
  const done = (id: ReturnType<typeof sql>) => sql`coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = ${id} and pe.tenant_id = ${ctx.tenantId}), 0)`;
  const observed = (id: ReturnType<typeof sql>) => sql`exists (select 1 from observations o where o.allocation_id = ${id} and o.tenant_id = ${ctx.tenantId})`;
  const res = await tx.execute(sql`
    select a.id as done_id, a.location_node_id as done_node, b.id as next_id, b.location_node_id as next_node, a.layer, a.to_chainage as edge
    from allocations a
    join allocations b on b.boq_item_id = a.boq_item_id and b.layer = a.layer and b.from_chainage = a.to_chainage and b.tenant_id = a.tenant_id
    where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and a.layer is not null and a.to_chainage - a.from_chainage >= 250 and b.to_chainage - b.from_chainage >= 250
      and ${done(sql`a.id`)} >= a.quantity and ${done(sql`b.id`)} = 0 and not ${observed(sql`a.id`)} and not ${observed(sql`b.id`)}
    order by a.to_chainage, a.layer
    limit 1
  `);
  const r = res.rows[0] as { done_id: string; done_node: string; next_id: string; next_node: string; layer: string; edge: string } | undefined;
  if (!r) return;
  const edge = Number(r.edge);
  const now = Date.now();
  const seen = (i: number, allocationId: string, locationNodeId: string, fromChainage: number, toChainage: number, isDone: boolean) => ({
    tenantId: ctx.tenantId,
    projectId,
    idempotencyKey: `sample-range-${projectId}-${i}`,
    locationNodeId,
    allocationId,
    estimatedPercent: isDone ? "100" : "0",
    fromChainage: String(fromChainage),
    toChainage: String(toChainage),
    percentOfRange: true,
    layer: r.layer,
    confidence: "0.88",
    modelName: "photon-sample",
    modelVersion: "demo-1",
    captureDeviceId: "CAM-05",
    capturedAt: new Date(now - (30 - i * 5) * 60_000),
    processedAt: new Date(now - (25 - i * 5) * 60_000),
    evidence: [],
    note: isDone ? "Layer looks laid and compacted over this stretch." : "Layer not visible over this stretch: the layer below is exposed.",
    status: "shown",
  });
  await tx.insert(s.observations).values([seen(0, r.done_id, r.done_node, edge - 250, edge, false), seen(1, r.next_id, r.next_node, edge, edge + 250, true)]);
}

/**
 * GPS positions of the frames, so the observation overlay on the site and road maps has something to show. Two in
 * three observations get a position: on a road, on the centreline at the middle of the observed stretch (or at the
 * structure), and on a building site, a point spread over the boundary. The newest road observation loses its
 * chainage range, so the demo shows an observation placed by GPS alone; those without a position are drawn by chainage.
 */
async function placeObservations(tx: Tx, ctx: SeedCtx, projectId: string) {
  const rows = (
    await tx.execute(sql`
      select o.id, coalesce((o.from_chainage + o.to_chainage) / 2, a.from_chainage) as chainage
      from observations o join allocations a on a.id = o.allocation_id and a.tenant_id = o.tenant_id
      where o.project_id = ${projectId} and o.tenant_id = ${ctx.tenantId}
      order by o.captured_at desc, o.id
    `)
  ).rows as { id: string; chainage: string | null }[];
  for (const [i, o] of rows.entries()) {
    if (i % 3 === 2) continue;
    const accuracy = 3 + ((i * 7) % 6);
    if (o.chainage !== null) {
      await tx.execute(sql`
        update observations o set
          position = ST_LineInterpolatePoint(al.geom, least(1, greatest(0, (${o.chainage}::numeric - al.start_chainage) / nullif(al.end_chainage - al.start_chainage, 0)))),
          position_accuracy_m = ${accuracy}
          ${i === 0 ? sql`, from_chainage = null, to_chainage = null` : sql``}
        from alignments al
        where o.id = ${o.id} and o.tenant_id = ${ctx.tenantId} and al.project_id = o.project_id and al.tenant_id = o.tenant_id and al.geom is not null
      `);
    } else {
      // Spread over the site's extent (golden-ratio steps), pulled inside the boundary.
      const u = 0.15 + ((i * 0.618) % 1) * 0.7;
      const v = 0.15 + ((i * 0.382 + 0.5) % 1) * 0.7;
      await tx.execute(sql`
        update observations o set
          position = ST_ClosestPoint(p.geom, ST_SetSRID(ST_MakePoint(ST_XMin(p.geom) + ${u} * (ST_XMax(p.geom) - ST_XMin(p.geom)), ST_YMin(p.geom) + ${v} * (ST_YMax(p.geom) - ST_YMin(p.geom))), 4326)),
          position_accuracy_m = ${accuracy}
        from projects p
        where o.id = ${o.id} and o.tenant_id = ${ctx.tenantId} and p.id = o.project_id and p.tenant_id = o.tenant_id and p.geom is not null
      `);
    }
  }
}

/**
 * Period review history: the month before last is closed and reviewed (a few items behind target have a reason
 * and a recovery task, one of them overdue), and last month is open with its proposed targets, ready to close in
 * the demo.
 */
export async function seedPeriods(tx: Tx, ctx: SeedCtx, projectId: string, reviews: { reason: string; action: string }[]) {
  const today = iso(todayUtc());
  // Seeded projects follow the default settings: calendar months.
  const { period: rule, periodBehindThresholdPct } = DEFAULT_SETTINGS;
  const lastMonth = periodContaining(rule, addIsoDays(periodContaining(rule, today).start, -1));
  const before = periodContaining(rule, addIsoDays(lastMonth.start, -1));

  const first = await openPeriod(tx, { tenantId: ctx.tenantId, projectId, kind: rule.kind, range: before });
  await closePeriod(tx, { tenantId: ctx.tenantId, projectId, periodId: first.period.id, range: before, actorId: ctx.actorId, behindThresholdPct: periodBehindThresholdPct, calendar: scheduleCalendarOf(DEFAULT_SETTINGS), today });
  const behind = (await snapshotFigures(tx, ctx.tenantId, first.period.id))
    .filter((f) => reviewStatus(f, periodBehindThresholdPct) === "behind")
    .sort((a, b) => (effectiveTarget(b) - b.achieved) * (b.rate ?? 0) - (effectiveTarget(a) - a.achieved) * (a.rate ?? 0));
  for (const [i, r] of reviews.entries()) {
    const f = behind[i];
    if (!f) break;
    // First action is overdue, second is done, the rest are due after today.
    const due = i === 0 ? addIsoDays(today, -4) : i === 1 ? addIsoDays(before.end, 10) : addIsoDays(today, 7 * i);
    const where = (
      await tx.execute(sql`select b.code, n.name from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes n on n.id = a.location_node_id where a.id = ${f.allocationId} and a.tenant_id = ${ctx.tenantId}`)
    ).rows[0] as { code: string; name: string };
    const [task] = await tx
      .insert(s.tasks)
      .values({
        tenantId: ctx.tenantId,
        projectId,
        title: `${r.action} (${where.code} at ${where.name})`,
        assigneeId: ctx.actorId,
        dueDate: due,
        status: i === 1 ? "done" : "open",
        doneAt: i === 1 ? new Date() : null,
        entityType: "allocation",
        entityId: f.allocationId,
        periodId: first.period.id,
        createdBy: ctx.actorId,
      })
      .returning({ id: s.tasks.id });
    await tx.execute(sql`
      update period_snapshots set reason = ${r.reason}, recovery_action = ${r.action}, task_id = ${task!.id}
      where period_id = ${first.period.id} and allocation_id = ${f.allocationId} and tenant_id = ${ctx.tenantId}
    `);
  }
  await openPeriod(tx, { tenantId: ctx.tenantId, projectId, kind: rule.kind, range: lastMonth });
}

const addIsoDays = (d: string, n: number) => iso(addDays(new Date(`${d}T00:00:00Z`), n));
