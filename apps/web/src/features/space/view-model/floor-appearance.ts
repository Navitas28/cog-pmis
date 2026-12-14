import { aiVarianceLevel, resolveLabel, type SpaceMode, type SpaceNode, type TimelineAi, type TimelineFrame } from "@pmis/shared";
import { type Labeler, statusFor } from "@/features/project/progress-colors";
import type { SpaceColorSettings } from "./types";

/** How a node's shape looks in a colour mode: fill colour (a theme colour), the flags and the short figure on its label. */
export interface NodeAppearance {
  color: string;
  /** For example "72%", "-12 pts", "Delayed" or "AI 88%"; null when there is nothing to say (no work, no AI estimate). */
  label: string | null;
  /** The figures behind the colour in one line, for a tooltip: "Planned 52% · 12 pts behind · AI 31%". */
  hint: string;
  /** Reported more than `statusDelayedPts` behind planned, whatever the mode (the stack view's amber ring). */
  behind: boolean;
  /** The AI estimate and reported progress differ by the AI threshold or more, whatever the mode. */
  aiFlag: boolean;
}

/** The schedule statuses in words: label keys where the app has one, else plain words. */
const scheduleWord = (band: string, label: Labeler): string | null =>
  band === "on_track" || band === "delayed" ? label(band) : band === "not_started" ? "Not started" : band === "done" ? "Done" : null;

/**
 * The look of a node at a frame of the timeline in a colour mode: progress (reported percent), variance (reported
 * minus planned), schedule (not started, on track, delayed, done from the variance and `statusDelayedPts`) or ai (AI
 * estimate against reported, by `aiVarianceThresholdPts`). A node the frame has no figures for is drawn as no work.
 */
export function floorAppearance(
  node: SpaceNode,
  mode: SpaceMode,
  frame: TimelineFrame | null,
  settings: SpaceColorSettings,
  ai: TimelineAi[] = [],
  label: Labeler = (key) => resolveLabel(key),
): NodeAppearance {
  const figures = frame?.nodes.find((n) => n.id === node.id) ?? { percent: null, plannedPercent: null };
  const estimate = ai.find((a) => a.id === node.id) ?? null;
  const { percent, plannedPercent } = figures;
  const band = statusFor(mode, { percent, plannedPercent, ai: estimate }, settings, label);
  const gap = percent !== null && plannedPercent !== null ? plannedPercent - percent : null;
  const behind = gap !== null && gap > settings.statusDelayedPts + 1e-9;
  return {
    color: band.color,
    label: labelOf(mode, band.key, percent, gap, estimate, label),
    hint: hintOf(percent, plannedPercent, behind ? gap : null, estimate, label),
    behind,
    aiFlag: estimate !== null && aiVarianceLevel(estimate.variance, settings) === "flag",
  };
}

function hintOf(percent: number | null, planned: number | null, behindPts: number | null, ai: TimelineAi | null, label: Labeler): string {
  const parts = [
    planned !== null ? `Planned ${Math.round(planned)}%` : null,
    behindPts !== null ? `${Math.round(behindPts)} pts behind` : null,
    ai ? `AI ${Math.round(ai.percent)}%` : null,
  ].filter((p): p is string => p !== null);
  return parts.length ? parts.join(" · ") : percent === null ? "No work placed" : label("no_plan");
}

function labelOf(mode: SpaceMode, band: string, percent: number | null, gap: number | null, ai: TimelineAi | null, label: Labeler): string | null {
  switch (mode) {
    case "progress":
      return percent === null ? null : `${Math.round(percent)}%`;
    case "variance": {
      // Reported minus planned, so ahead reads "+3 pts" and behind "-12 pts".
      if (gap === null) return null;
      const pts = Math.round(-gap);
      return pts === 0 ? "On plan" : `${pts > 0 ? "+" : "-"}${Math.abs(pts)} pts`;
    }
    case "schedule":
      return scheduleWord(band, label);
    case "ai":
      return ai ? `AI ${Math.round(ai.percent)}%` : null;
  }
}
