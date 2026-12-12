/**
 * The approved terms of BOQ items (ADR 0012): what billing may use. Current quantity and rate come from the original
 * values plus approved variation lines only; pending lines never count, so nothing on a pending line can be billed.
 */

export interface RateHistory {
  /** Original rate, or for a non-tendered item the rate its variation approved. Null when the item has none yet. */
  baseRate: string | null;
  /** Approved rate changes in approval order. */
  rateChanges: { effectiveDate: string; rate: string }[];
}

/** The rate in force on a date (YYYY-MM-DD): the latest-dated approved rate change on or before it, else the base rate. */
export function rateOn(item: RateHistory, date: string): string | null {
  let best: { effectiveDate: string; rate: string } | null = null;
  for (const c of item.rateChanges) {
    // Ties on the same day: the later approval wins.
    if (c.effectiveDate <= date && (!best || c.effectiveDate >= best.effectiveDate)) best = c;
  }
  return best?.rate ?? item.baseRate;
}
