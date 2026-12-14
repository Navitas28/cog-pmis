import type { SpaceTimeline, TimelineFrame } from "@pmis/shared";

/** The frame the slider shows for a date: the last frame on or before it, else the first; null without frames. */
export function frameAt(_timeline: SpaceTimeline, _date: string): TimelineFrame | null {
  throw new Error("not implemented");
}
