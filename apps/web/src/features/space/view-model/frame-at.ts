import type { SpaceTimeline, TimelineFrame } from "@pmis/shared";

/**
 * The frame the slider shows for a date: the last frame on or before it, else the first; null without frames.
 * Without a date, today's frame (the default view is the model as it stands).
 */
export function frameAt(timeline: SpaceTimeline, date: string | undefined): TimelineFrame | null {
  const target = date ?? timeline.today;
  let found: TimelineFrame | null = timeline.frames[0] ?? null;
  // Frames are in date order; ISO dates compare as strings.
  for (const f of timeline.frames) {
    if (f.date > target) break;
    found = f;
  }
  return found;
}

