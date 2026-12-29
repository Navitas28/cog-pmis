/**
 * Coverage of linear work (domain model 8.2): progress on a road is recorded as chainage ranges per side,
 * and done length is found by merging the ranges, so reporting the same stretch twice never counts twice.
 * A range correction removes a stretch again, so coverage is additions minus removals, applied in order.
 */
import type { Side } from "@pmis/shared";

export interface ChainageRange {
  from: number;
  to: number;
  side: Side;
}

export type Lane = "lhs" | "rhs";
export const lanesOf = (side: Side | null | undefined): Lane[] => (side === "lhs" ? ["lhs"] : side === "rhs" ? ["rhs"] : ["lhs", "rhs"]);

/** Union of [from, to) intervals as sorted, non-overlapping intervals. Touching intervals merge. */
export function union(intervals: [number, number][]): [number, number][] {
  const sorted = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** [from, to) intervals minus one interval, keeping what lies before and after it. */
const subtract = (intervals: [number, number][], [a, b]: [number, number]): [number, number][] =>
  b > a ? intervals.flatMap(([x, y]): [number, number][] => [[x, Math.min(y, a)], [Math.max(x, b), y]]).filter(([x, y]) => y > x) : intervals;

/** A reported range or a range correction, as recorded on a progress entry. */
export interface RangeEntry extends ChainageRange {
  /** True for a range correction that takes the stretch out of the covered work. */
  removes: boolean;
}

/**
 * Covered stretches after applying range entries in the order they were recorded: additions merge in,
 * removals cut out. The result is one range per covered stretch and lane, ready for coveredLength and coveredRanges.
 */
export function coverageOf(entries: RangeEntry[]): ChainageRange[] {
  const lanes: Record<Lane, [number, number][]> = { lhs: [], rhs: [] };
  for (const e of entries) {
    for (const lane of lanesOf(e.side)) lanes[lane] = e.removes ? subtract(lanes[lane], [e.from, e.to]) : union([...lanes[lane], [e.from, e.to]]);
  }
  return (Object.keys(lanes) as Lane[]).flatMap((lane) => lanes[lane].map(([from, to]) => ({ from, to, side: lane })));
}

/** Work over a chainage range, with the locations it lies in from the top of the tree down to its own. */
export interface PlacedWork extends ChainageRange {
  branch: {
    id: string;
    name: string;
    /** The chainage the location uses: its own range or, when it has none, the ranges of the locations below it. */
    ground: ChainageRange[];
  }[];
}

/** True when two sides have a lane in common. */
export const sharesSide = (a: Side | null, b: Side | null) => lanesOf(a).some((l) => lanesOf(b).includes(l));
const overlaps = (a: ChainageRange, b: ChainageRange) => a.from < b.to && b.from < a.to && sharesSide(a.side, b.side);

/**
 * The locations that use the same chainage for different ground, among those some work lies in: branches of the tree
 * that part from each other and overlap, themselves or in the work, on a shared side. A range without a location
 * cannot tell them apart. In name order; empty when every chainage means one place.
 */
export function chainageClashes(work: readonly PlacedWork[]): string[] {
  const names = new Map<string, string>();
  work.forEach((a, i) => {
    for (const b of work.slice(i + 1)) {
      const at = a.branch.findIndex((n, k) => n.id !== b.branch[k]?.id);
      const [x, y] = [a.branch[at], b.branch[at]];
      // The same location, or one inside the other: one place.
      if (!x || !y) continue;
      // The work counts as ground too: it can have a chainage where its location, and those below, have none.
      if (![...x.ground, a].some((g) => [...y.ground, b].some((h) => overlaps(g, h)))) continue;
      names.set(x.id, x.name).set(y.id, y.name);
    }
  });
  return [...names.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

const unionLength = (intervals: [number, number][]) => union(intervals).reduce((s, [a, b]) => s + b - a, 0);
const onLane = (ranges: ChainageRange[], lane: Lane) => ranges.filter((r) => lanesOf(r.side).includes(lane)).map((r): [number, number] => [r.from, r.to]);

/** Done stretches of one lane (carriageway side), merged, for drawing coverage on a map. */
export function coveredRanges(ranges: ChainageRange[], lane: Lane): { from: number; to: number }[] {
  return union(onLane(ranges, lane)).map(([from, to]) => ({ from, to }));
}

/**
 * Done stretches of one allocation per lane of its side, after its range entries in recorded order, clipped to its
 * own from..to: what the map draws for it (progress/linear) and the model timeline replays.
 */
export function allocationCoverage(entries: RangeEntry[], side: Side | null | undefined, from: number, to: number): { lane: Lane; from: number; to: number }[] {
  if (!(to > from)) return [];
  const covered = coverageOf(entries);
  return lanesOf(side).flatMap((lane) =>
    coveredRanges(covered, lane)
      .map((r) => ({ lane, from: Math.max(from, r.from), to: Math.min(to, r.to) }))
      .filter((r) => r.to > r.from),
  );
}

/**
 * Done length for an allocation on the given side, in metres of the allocation's own width.
 * For a two-sided allocation each side is half the work, so one side done over 400 m counts as 200 m.
 */
export function coveredLength(ranges: ChainageRange[], allocationSide: Side | null | undefined): number {
  const lanes = lanesOf(allocationSide);
  let sum = 0;
  for (const lane of lanes) {
    sum += unionLength(onLane(ranges, lane));
  }
  return sum / lanes.length;
}

/**
 * Share (0 to 1) of the stretch from..to that is covered, on the allocation's side: what the site reports over a
 * range an AI observation looked at (ADR 0006 revision 2).
 */
export function coveredShareWithin(ranges: ChainageRange[], allocationSide: Side | null | undefined, from: number, to: number): number {
  if (!(to > from)) return 0;
  const clipped = ranges.map((r) => ({ ...r, from: Math.max(r.from, from), to: Math.min(r.to, to) })).filter((r) => r.to > r.from);
  return coveredLength(clipped, allocationSide) / (to - from);
}
