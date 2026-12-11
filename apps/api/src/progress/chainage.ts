/**
 * Coverage of linear work (domain model 8.2): progress on a road is recorded as chainage ranges per side,
 * and done length is found by merging the ranges, so reporting the same stretch twice never counts twice.
 */
import type { Side } from "@pmis/shared";

export interface ChainageRange {
  from: number;
  to: number;
  side: Side;
}

type Lane = "lhs" | "rhs";
const lanesOf = (side: Side | null | undefined): Lane[] => (side === "lhs" ? ["lhs"] : side === "rhs" ? ["rhs"] : ["lhs", "rhs"]);

/** Length of the union of [from, to) intervals. */
function unionLength(intervals: [number, number][]): number {
  const sorted = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curFrom = -Infinity;
  let curTo = -Infinity;
  for (const [a, b] of sorted) {
    if (a > curTo) {
      if (curTo > curFrom) total += curTo - curFrom;
      curFrom = a;
      curTo = b;
    } else if (b > curTo) curTo = b;
  }
  if (curTo > curFrom) total += curTo - curFrom;
  return total;
}

/**
 * Done length for an allocation on the given side, in metres of the allocation's own width.
 * For a two-sided allocation each side is half the work, so one side done over 400 m counts as 200 m.
 */
export function coveredLength(ranges: ChainageRange[], allocationSide: Side | null | undefined): number {
  const lanes = lanesOf(allocationSide);
  let sum = 0;
  for (const lane of lanes) {
    sum += unionLength(ranges.filter((r) => lanesOf(r.side).includes(lane)).map((r) => [r.from, r.to]));
  }
  return sum / lanes.length;
}
