/**
 * Pure parts of the model timeline (ADR 0027): which dates get a frame, and the coverage of road layers per lane at a
 * frame. No database here; the service loads everything once and calls these per frame.
 */
import { type Side, SPACE_LANES, type SpaceRange, type TimelineLane } from "@pmis/shared";
import { allocationCoverage, lanesOf, type RangeEntry, union } from "../progress/chainage";

/** The last day (YYYY-MM-DD) of month `m` (1-12) of year `y`. */
const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/**
 * Frame dates: the last day of every month from the month of `first` to the month of the later of `today` and
 * `planFinish`, plus `today`, sorted and unique. Without a first date (no plan and nothing recorded) only today.
 */
export function frameDates(today: string, first: string | null, planFinish: string | null): string[] {
  if (!first) return [today];
  const last = planFinish && planFinish > today ? planFinish : today;
  const start = first < today ? first : today;
  const dates = new Set([today]);
  let [y, m] = start.split("-").map(Number) as [number, number];
  const [ly, lm] = last.split("-").map(Number) as [number, number];
  while (y < ly || (y === ly && m <= lm)) {
    dates.add(monthEnd(y, m));
    if (++m > 12) [y, m] = [y + 1, 1];
  }
  return [...dates].sort();
}

/** A ranged allocation of a road layer, as the timeline replays it. */
export interface LayerAllocation {
  id: string;
  layer: string;
  from: number;
  to: number;
  side: Side | null;
}

/**
 * Covered and planned stretches of every layer and lane at one frame, layers in `layers` order, lanes lhs then rhs.
 * - covered: each allocation's range entries by the frame date, in recorded order, clipped to the allocation
 *   (as progress/linear?asOf draws them), then merged over the layer's allocations.
 * - planned: each allocation's planned share by the frame date (0 to 1) laid from its from-chainage on each lane of its
 *   side, so an allocation planned 40% done plans its first 40%; merged over the layer's allocations.
 */
export function laneCoverage(
  layers: string[],
  allocations: LayerAllocation[],
  ranges: Map<string, RangeEntry[]>,
  plannedShare: (allocationId: string) => number,
): TimelineLane[] {
  const covered = new Map<string, [number, number][]>();
  const planned = new Map<string, [number, number][]>();
  const keyOf = (layer: string, lane: string) => `${layer}|${lane}`;
  const push = (m: Map<string, [number, number][]>, key: string, r: [number, number]) => {
    const list = m.get(key);
    if (list) list.push(r);
    else m.set(key, [r]);
  };
  for (const a of allocations) {
    const entries = ranges.get(a.id);
    if (entries) for (const r of allocationCoverage(entries, a.side, a.from, a.to)) push(covered, keyOf(a.layer, r.lane), [r.from, r.to]);
    const share = Math.min(1, Math.max(0, plannedShare(a.id)));
    const reach = a.from + share * (a.to - a.from);
    if (reach > a.from) for (const lane of lanesOf(a.side)) push(planned, keyOf(a.layer, lane), [a.from, reach]);
  }
  const merged = (list: [number, number][] | undefined): SpaceRange[] => (list ? union(list) : []);
  return layers.flatMap((layer) => SPACE_LANES.map((lane) => ({ layer, lane, covered: merged(covered.get(keyOf(layer, lane))), planned: merged(planned.get(keyOf(layer, lane))) })));
}
