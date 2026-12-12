/**
 * Spreading money over months without floating point (ADR 0015). An amount is spread over the calendar days of a
 * date window along a cost loading curve (as cost loading does, cost-loading.ts), from a given day on: what is left
 * follows the rest of the curve. Each month gets the cumulative amount at its last day minus the cumulative amount
 * before it, each rounded to the paisa, so the months always add up to the amount exactly.
 */
import { type CostCurve, costCurveShare, decimal } from "@pmis/shared";

const DAY = 86_400_000;
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** Curve shares are rounded to a billionth before they meet money. */
const SHARE_DENOMINATOR = 1_000_000_000;

/** Amount per month ("YYYY-MM"), for the part of the window from `from` on. Months without an amount are absent. */
export function spreadByMonth(amount: string, window: { start: string; finish: string }, from?: string, curve: CostCurve = "linear"): Map<string, string> {
  const out = new Map<string, string>();
  if (decimal.cmp(amount, "0") === 0) return out;
  const first = toDay(window.start);
  const last = Math.max(first, toDay(window.finish));
  const begin = Math.max(first, from ? toDay(from) : first);
  if (begin > last) {
    out.set(isoOf(begin).slice(0, 7), decimal.norm(amount));
    return out;
  }
  const days = last - first + 1;
  const doneBefore = costCurveShare(curve, (begin - first) / days);
  /** Share of what is left that is done by the end of day d, as a fraction of whole numbers. */
  const shareBy = (d: number): [number, number] => {
    if (d >= last) return [1, 1];
    if (curve === "linear") return [d - begin + 1, last - begin + 1];
    const s = (costCurveShare(curve, (d - first + 1) / days) - doneBefore) / (1 - doneBefore);
    return [Math.round(Math.min(1, Math.max(0, s)) * SHARE_DENOMINATOR), SHARE_DENOMINATOR];
  };
  let before = "0";
  let d = begin;
  while (d <= last) {
    const date = new Date(d * DAY);
    const end = Math.min(last, Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY) - 1);
    const [n, den] = shareBy(end);
    const cumulative = decimal.fraction(amount, n, den);
    const part = decimal.sub(cumulative, before);
    if (decimal.cmp(part, "0") !== 0) out.set(isoOf(d).slice(0, 7), part);
    before = cumulative;
    d = end + 1;
  }
  return out;
}
