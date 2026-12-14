import type { SpaceMode, SpaceNode, TimelineAi, TimelineFrame } from "@pmis/shared";
import type { SpaceColorSettings } from "./types";

/** How a node's shape looks in a colour mode: fill colour (a theme colour), opacity, and the short figure on its label. */
export interface FloorAppearance {
  color: string;
  opacity: number;
  /** For example "72%" or "-12 pts"; null when there is nothing to say (no work, no AI estimate). */
  label: string | null;
}

/**
 * The look of a node at a frame of the timeline in a colour mode: progress (reported percent), variance (reported
 * minus planned), schedule (on track, delayed, critical from the variance and `statusDelayedPts`) or ai (AI estimate
 * against reported, by `aiVarianceThresholdPts`). A node the frame has no figures for is drawn as no work.
 */
export function floorAppearance(_node: SpaceNode, _mode: SpaceMode, _frame: TimelineFrame | null, _settings: SpaceColorSettings, _ai: TimelineAi[] = []): FloorAppearance {
  throw new Error("not implemented");
}
