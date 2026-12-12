/**
 * Actual start and finish of an activity from the progress recorded on its linked allocations (ADR 0014).
 * Derived on every read, never stored, so corrections and accepted AI observations are always reflected.
 */

export interface LinkedProgress {
  /** Quantity of the allocation. */
  quantity: number;
  /** Progress entries on the allocation: date of work and quantity (negative for corrections). */
  entries: { workDate: string; quantity: number }[];
}

const EPS = 1e-9;
/** Work within this share of the quantity counts as complete, so entries rounded on the way still finish the work. */
export const COMPLETE_TOLERANCE = 0.001;

/**
 * Actual start: the first day work was recorded on any linked allocation (while some work remains recorded).
 * Actual finish: once every linked allocation is complete, the day the last of them reached its full quantity
 * (within COMPLETE_TOLERANCE).
 */
export function actualDatesFromProgress(allocations: LinkedProgress[]): { actualStart: string | null; actualFinish: string | null } {
  let start: string | null = null;
  let finish: string | null = null;
  let allComplete = true;
  let counted = 0;
  for (const a of allocations) {
    const entries = [...a.entries].sort((x, y) => x.workDate.localeCompare(y.workDate));
    let total = 0;
    let firstWork: string | null = null;
    let completeSince: string | null = null;
    for (const en of entries) {
      total += en.quantity;
      if (total > EPS && !firstWork) firstWork = en.workDate;
      if (total <= EPS) firstWork = null;
      if (a.quantity > 0 && total >= a.quantity * (1 - COMPLETE_TOLERANCE) - EPS) completeSince ??= en.workDate;
      else completeSince = null;
    }
    if (firstWork && (!start || firstWork < start)) start = firstWork;
    if (a.quantity <= 0) continue;
    counted++;
    if (!completeSince) allComplete = false;
    else if (!finish || completeSince > finish) finish = completeSince;
  }
  if (!start) return { actualStart: null, actualFinish: null };
  return { actualStart: start, actualFinish: counted > 0 && allComplete ? finish : null };
}
