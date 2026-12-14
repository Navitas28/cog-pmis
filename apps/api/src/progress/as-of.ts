/**
 * Progress as of a date: only entries whose date of work is on or before the date count, and range entries
 * (additions and range corrections) still apply in the order they were recorded (`seq`, ADR 0018).
 * Without a date every entry counts.
 *
 * Two paths, one rule:
 * - `workDoneBy(asOf, column?)` - SQL condition for one date, appended to a query on progress entries:
 *     sql`... where pe.allocation_id = a.id ${workDoneBy(asOf)}`  (column defaults to `pe.work_date`)
 * - `loadProgressHistory(db, tenantId, projectId)` once, then `progressAsOf(history, asOf)` per date - for many
 *   dates (timeline frames), filtered in memory:
 *     const history = await loadProgressHistory(db, tenantId, projectId);
 *     for (const frame of frames) { const { done, ranges } = progressAsOf(history, frame); ... }
 *   `done` is the summed quantity per allocation; cap it as the endpoints do, `Math.min(done, quantity) * rate` for value;
 *   `ranges` are the range entries per allocation in `seq` order, ready for `coverageOf`.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../common/db.module";
import type { ChainageRange, RangeEntry } from "./chainage";

/** `and <column> <= asOf`, or nothing without a date. */
export const workDoneBy = (asOf: string | undefined, column: SQL = sql`pe.work_date`): SQL => (asOf ? sql`and ${column} <= ${asOf}` : sql``);

/** One progress entry of a project, as needed to replay progress at any date. */
export interface DatedEntry {
  allocationId: string;
  /** Date of work, YYYY-MM-DD. */
  workDate: string;
  quantity: number;
  /** The chainage range it adds or removes; null for an entry without a range. */
  range: RangeEntry | null;
}

/** Every progress entry on the project's allocations (as the endpoints scope them), in the order recorded (`seq`). */
export async function loadProgressHistory(db: Db, tenantId: string, projectId: string): Promise<DatedEntry[]> {
  const res = await db.execute(sql`
    select pe.allocation_id, to_char(pe.work_date, 'YYYY-MM-DD') as work_date, pe.quantity, pe.from_chainage, pe.to_chainage, pe.side, pe.removes_range
    from progress_entries pe join allocations a on a.id = pe.allocation_id and a.tenant_id = pe.tenant_id
    where a.project_id = ${projectId} and pe.tenant_id = ${tenantId}
    order by pe.seq
  `);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    allocationId: String(r.allocation_id),
    workDate: String(r.work_date),
    quantity: Number(r.quantity),
    range: toRangeEntry(r),
  }));
}

/**
 * Quantity done and range entries per allocation, counting only entries with a date of work on or before `asOf`.
 * `done` is not capped: the endpoints read min(done, allocated quantity), times the rate for value.
 */
export function progressAsOf(history: DatedEntry[], asOf?: string): { done: Map<string, number>; ranges: Map<string, RangeEntry[]> } {
  const done = new Map<string, number>();
  const ranges = new Map<string, RangeEntry[]>();
  for (const e of history) {
    if (asOf && e.workDate > asOf) continue;
    done.set(e.allocationId, (done.get(e.allocationId) ?? 0) + e.quantity);
    if (!e.range) continue;
    const list = ranges.get(e.allocationId);
    if (list) list.push(e.range);
    else ranges.set(e.allocationId, [e.range]);
  }
  // Entries hold four decimals, so rounding the float sum gives the exact sum the SQL path reads.
  for (const [id, q] of done) done.set(id, Math.round(q * 10_000) / 10_000);
  return { done, ranges };
}

/** The range entry of a progress entry row (snake_case columns), or null when it has no range. */
export function toRangeEntry(r: Record<string, unknown>): RangeEntry | null {
  if (r.from_chainage === null || r.to_chainage === null) return null;
  return { from: Number(r.from_chainage), to: Number(r.to_chainage), side: (r.side as ChainageRange["side"]) ?? "both", removes: Boolean(r.removes_range) };
}
