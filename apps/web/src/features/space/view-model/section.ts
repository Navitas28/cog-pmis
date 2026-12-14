import { type CrossSection, SPACE_LANES, type SpaceLane, type SpaceRange, type TimelineFrame } from "@pmis/shared";

/** One layer in a section cut: its thickness and base, and per lane whether it is done and planned done there. */
export interface SectionLayer {
  layer: string;
  thicknessM: number;
  /** Height of the layer's bottom above formation level, in metres. */
  baseM: number;
  lanes: { lane: SpaceLane; done: boolean; planned: boolean }[];
}

/** Whether a chainage lies in one of the [from, to) ranges. */
const inRanges = (ranges: SpaceRange[] | undefined, chainage: number) => !!ranges?.some(([from, to]) => from <= chainage && chainage < to);

/** To the millimetre, so summed thicknesses read as typed (0.7 + 0.25 = 0.95). */
const mm = (m: number) => Math.round(m * 1000) / 1000;

/**
 * The layer stack of the cross-section at a chainage, bottom up, with each layer's status per lane at the frame: done
 * where a covered range holds the chainage, planned where a planned range does. Ranges are half open, as the API keeps
 * them. No frame (still loading) or a layer the frame has no lane for reads as neither done nor planned.
 */
export function sectionStack(frame: TimelineFrame | null, crossSection: CrossSection, chainage: number): SectionLayer[] {
  let base = 0;
  return crossSection.layers.map(({ layer, thicknessM }) => {
    const baseM = mm(base);
    base += thicknessM;
    return {
      layer,
      thicknessM,
      baseM,
      lanes: SPACE_LANES.map((lane) => {
        const l = frame?.lanes.find((x) => x.layer === layer && x.lane === lane);
        return { lane, done: inRanges(l?.covered, chainage), planned: inRanges(l?.planned, chainage) };
      }),
    };
  });
}

/** How far into a stretch behind plan the cut opens, at most, in metres: close to where the gap begins. */
const INTO_GAP_M = 50;

/**
 * Where the section cut opens, in chainage, so it shows something at once: a little into the first stretch behind plan
 * in the frame (planned done by then, not done, on any layer and lane), looked for within the selected stretch when one
 * is selected, else along the whole road; with nothing behind plan there, at the middle of the selection, else of the
 * road.
 */
export function sectionOpening(s: {
  startChainage: number;
  endChainage: number;
  selected: { fromChainage: number | null; toChainage: number | null } | null;
  frame: TimelineFrame | null;
}): number {
  const { fromChainage: from, toChainage: to } = s.selected ?? { fromChainage: null, toChainage: null };
  const [lo, hi] = from !== null && to !== null && to > from ? [from, to] : [s.startChainage, s.endChainage];
  const clamp = (c: number) => Math.round(Math.min(hi, Math.max(lo, c)));
  let first: SpaceRange | null = null;
  for (const lane of s.frame?.lanes ?? []) {
    const gap = behind(lane.planned, lane.covered)
      .map(([a, b]): SpaceRange => [Math.max(a, lo), Math.min(b, hi)])
      .find(([a, b]) => a < b);
    if (gap && (!first || gap[0] < first[0])) first = gap;
  }
  if (first) return clamp(first[0] + Math.min((first[1] - first[0]) / 2, INTO_GAP_M));
  return clamp((lo + hi) / 2);
}

/** The parts of the planned ranges no covered range holds, in order (both sorted and merged, as the API keeps them). */
function behind(planned: SpaceRange[], covered: SpaceRange[]): SpaceRange[] {
  const out: SpaceRange[] = [];
  for (const [from, to] of planned) {
    let at = from;
    for (const [a, b] of covered) {
      if (b <= at || a >= to) continue;
      if (a > at) out.push([at, a]);
      at = Math.max(at, b);
      if (at >= to) break;
    }
    if (at < to) out.push([at, to]);
  }
  return out;
}
