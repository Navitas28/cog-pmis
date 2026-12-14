import type { CrossSection, SpaceLane, TimelineFrame } from "@pmis/shared";

/** One layer in a section cut: its thickness and base, and per lane whether it is done and planned done there. */
export interface SectionLayer {
  layer: string;
  thicknessM: number;
  /** Height of the layer's bottom above formation level, in metres. */
  baseM: number;
  lanes: { lane: SpaceLane; done: boolean; planned: boolean }[];
}

/** The layer stack of the cross-section at a chainage, bottom up, with each layer's status at the frame. */
export function sectionStack(_frame: TimelineFrame | null, _crossSection: CrossSection, _chainage: number): SectionLayer[] {
  throw new Error("not implemented");
}
