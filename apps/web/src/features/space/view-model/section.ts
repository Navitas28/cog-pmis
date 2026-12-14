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
