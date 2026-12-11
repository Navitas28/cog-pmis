/**
 * Generates realistic history for a seeded project: activities, baseline, weekly progress entries and cash.
 * Actual progress follows the plan shifted by a per-activity delay, so the demo shows slippage.
 */
import { eq } from "drizzle-orm";
import * as s from "../schema";
import { freezeBaseline } from "../../schedule/baseline";
import { addDays, day, iso, linearFraction, q, rng, type SeedCtx, todayUtc, type Tx } from "./helpers";
import type { StageDef } from "@pmis/shared";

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
  await freezeBaseline(tx, ctx.tenantId, projectId, ctx.actorId, "Contract baseline");
  return ids;
}

const sqlId = (id: string) => eq(s.activities.id, id);

/**
 * Weekly progress entries up to today, following each activity's plan shifted by its delay.
 * Also sets actual start and finish dates, and records monthly cash movements.
 */
export async function seedProgress(tx: Tx, ctx: SeedCtx, projectId: string, acts: ActivitySeed[], activityIds: Map<string, string>, seed: number) {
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

    await tx
      .update(s.activities)
      .set({ actualStart: iso(aStart), actualFinish: aFinish <= today ? iso(aFinish) : null })
      .where(eq(s.activities.id, activityIds.get(a.wbs)!));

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
            quantity: q(delta),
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

  // Cash: bill the customer at month end for work done; customer pays 45 days later net of 5% retention;
  // vendor and own costs run at about 82% of work value, paid 30 days after the month.
  const cash: (typeof s.cashTransactions.$inferInsert)[] = [];
  for (const [month, value] of [...valueByMonth.entries()].sort()) {
    const monthEnd = addDays(new Date(`${month}-01T00:00:00Z`), 31);
    monthEnd.setUTCDate(0);
    const billDate = monthEnd;
    const add = (direction: string, basis: string, amount: number, date: Date, reference: string) => {
      if (date <= today) cash.push({ tenantId: ctx.tenantId, projectId, direction, basis, amount: amount.toFixed(2), txnDate: iso(date), reference });
    };
    add("in", "billed", value, billDate, `RA-${month}`);
    add("in", "certified", value * 0.97, addDays(billDate, 15), `RA-${month}`);
    add("in", "received", value * 0.97 * 0.95, addDays(billDate, 45), `RA-${month}`);
    add("out", "paid", value * 0.82, addDays(billDate, 30), `VP-${month}`);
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
