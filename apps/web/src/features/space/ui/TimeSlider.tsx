import type { SpaceTimeline } from "@pmis/shared";
import type { ReactNode } from "react";

export interface TimeSliderProps {
  timeline: SpaceTimeline;
  /** YYYY-MM-DD. */
  at: string;
  onChange: (date: string) => void;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
}

/** Play, pause and scrub month by month through the model timeline, with today marked. */
export function TimeSlider(_props: TimeSliderProps): ReactNode {
  return null;
}
