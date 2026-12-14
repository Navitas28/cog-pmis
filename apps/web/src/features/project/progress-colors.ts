import { aiVarianceLevel, inSentence, resolveLabel, type Settings, type SpaceMode, type TimelineAi } from "@pmis/shared";

/**
 * Progress colour scale shared by the stack view, the map and the 3D space: lavender (just started) to violet (done).
 * Each step is named by a label key (not started, done) or by its percent range.
 */
const STEPS: ({ upTo: number; color: string } & ({ key: string } | { range: string }))[] = [
  { upTo: 0, color: "#eef0f4", key: "not_started" },
  { upTo: 25, color: "#dcd9fc", range: "1-25%" },
  { upTo: 50, color: "#b9b3f6", range: "26-50%" },
  { upTo: 75, color: "#8f87ee", range: "51-75%" },
  { upTo: 99.99, color: "#6a60ee", range: "76-99%" },
  { upTo: 100, color: "#4a3fd6", key: "done" },
];

export const NO_WORK_COLOR = "#f8fafc";

/** Amber of work behind plan: the `--color-behind` token in styles.css, here for canvases that cannot read CSS. */
export const BEHIND_COLOR = "#fbbf24";

export function progressColor(percent: number | null): string {
  if (percent === null) return NO_WORK_COLOR;
  return (STEPS.find((s) => percent <= s.upTo) ?? STEPS.at(-1)!).color;
}

/** Thresholds the colour modes read: points behind plan that count as delayed, and the AI variance threshold. */
export type ColorSettings = Pick<Settings, "statusDelayedPts" | "aiVarianceThresholdPts">;

/**
 * The figures of a location that colour it: reported and planned percent, and the latest AI estimate over the same
 * work (variance = reported minus AI, as progress/locations gives it).
 */
export interface ColorFigures {
  percent: number | null;
  plannedPercent: number | null;
  ai: Pick<TimelineAi, "percent" | "reportedPercent" | "variance"> | null;
}

/** Names a label key (on_track, delayed): `useLabels()` in components, so a company's own words show. */
export type Labeler = (key: string) => string;
const systemLabel: Labeler = (key) => resolveLabel(key);

/** The words of a progress step: its label key where it has one (not started, done), else its percent range. */
const stepLabel = (s: (typeof STEPS)[number], label: Labeler) => ("key" in s ? label(s.key) : s.range);

/** The legend of the progress scale, lightest first. */
export function progressLegend(label: Labeler = systemLabel): { color: string; label: string }[] {
  return STEPS.map((s) => ({ color: s.color, label: stepLabel(s, label) }));
}

/** A colour band of a mode: a stable key, its colour and the words for the legend and labels. */
export interface ColorBand {
  key: string;
  color: string;
  label: string;
}

const EPS = 1e-9;
const NONE: ColorBand = { key: "none", color: NO_WORK_COLOR, label: "No work" };

/**
 * The bands of the non-progress modes, built from the settings so the legend words carry the thresholds.
 * Behind plan is amber, the same as the stack view's behind ring; ahead is mint; the AI scale is in the AI colour.
 */
function bands(s: ColorSettings, label: Labeler) {
  const half = round1(s.statusDelayedPts / 2);
  const aiHalf = round1(s.aiVarianceThresholdPts / 2);
  return {
    variance: {
      ahead: { key: "ahead", color: "#86d7a8", label: `${label("ahead_of_plan")} by ${half}+ pts` },
      on_plan: { key: "on_plan", color: "#cdc9fb", label: label("on_plan") },
      slightly_behind: { key: "slightly_behind", color: "#fde4a8", label: `${half}-${s.statusDelayedPts} pts ${inSentence(label("behind_plan"))}` },
      behind: { key: "behind", color: BEHIND_COLOR, label: `More than ${s.statusDelayedPts} pts ${inSentence(label("behind_plan"))}` },
    },
    schedule: {
      not_started: { key: "not_started", color: "#eef0f4", label: label("not_started") },
      on_track: { key: "on_track", color: "#b9b3f6", label: label("on_track") },
      delayed: { key: "delayed", color: BEHIND_COLOR, label: `${label("delayed")} (${s.statusDelayedPts}+ pts behind)` },
      done: { key: "done", color: "#4a3fd6", label: label("done") },
    },
    ai: {
      ai_ok: { key: "ai_ok", color: "#c9ecd6", label: `Reported and AI within ${aiHalf} pts` },
      ai_warn: { key: "ai_warn", color: "#e3d4fa", label: `Reported and AI differ by ${aiHalf}+ pts` },
      ai_flag: { key: "ai_flag", color: "#a479e4", label: `Reported and AI differ by ${s.aiVarianceThresholdPts}+ pts` },
    },
  } satisfies Record<Exclude<SpaceMode, "progress">, Record<string, ColorBand>>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The colour band of a location's figures in a 3D colour mode:
 * - progress: the progress scale on reported percent;
 * - variance: planned minus reported against `statusDelayedPts` (behind past it, slightly behind past half of it,
 *   ahead when reported leads by more than half of it, else on plan); no work without both figures;
 * - schedule: done at 100%, delayed past `statusDelayedPts` behind plan, not started at 0%, else on track; no work
 *   without a reported figure;
 * - ai: the AI difference graded by `aiVarianceLevel` (either direction); none without an AI estimate.
 */
export function statusFor(mode: SpaceMode, f: ColorFigures, settings: ColorSettings, label: Labeler = systemLabel): ColorBand {
  const b = bands(settings, label);
  const gap = f.percent !== null && f.plannedPercent !== null ? f.plannedPercent - f.percent : null;
  const delayed = settings.statusDelayedPts;
  switch (mode) {
    case "progress": {
      const step = f.percent === null ? null : (STEPS.find((s) => f.percent! <= s.upTo) ?? STEPS.at(-1)!);
      return step ? { key: `p${step.upTo}`, color: step.color, label: stepLabel(step, label) } : NONE;
    }
    case "variance":
      if (gap === null) return NONE;
      if (gap > delayed + EPS) return b.variance.behind;
      if (gap > delayed / 2 + EPS) return b.variance.slightly_behind;
      if (-gap > delayed / 2 + EPS) return b.variance.ahead;
      return b.variance.on_plan;
    case "schedule":
      if (f.percent === null) return NONE;
      if (f.percent >= 100 - EPS) return b.schedule.done;
      if (gap !== null && gap > delayed + EPS) return b.schedule.delayed;
      if (f.percent <= EPS) return b.schedule.not_started;
      return b.schedule.on_track;
    case "ai": {
      if (!f.ai) return NONE;
      const level = aiVarianceLevel(f.ai.variance, settings);
      return level === "flag" ? b.ai.ai_flag : level === "warn" ? b.ai.ai_warn : b.ai.ai_ok;
    }
  }
}

/** The fill colour of a location's figures in a 3D colour mode (statusFor). */
export function colorFor(mode: SpaceMode, figures: ColorFigures, settings: ColorSettings): string {
  return statusFor(mode, figures, settings).color;
}

/** The legend of a colour mode: every colour it can give, in reading order, with the thresholds in the words. */
export function legendFor(mode: SpaceMode, settings: ColorSettings, label: Labeler = systemLabel): { color: string; label: string }[] {
  if (mode === "progress") return progressLegend(label);
  const b = bands(settings, label);
  const list: ColorBand[] =
    mode === "variance"
      ? [b.variance.ahead, b.variance.on_plan, b.variance.slightly_behind, b.variance.behind, NONE]
      : mode === "schedule"
        ? [b.schedule.not_started, b.schedule.on_track, b.schedule.delayed, b.schedule.done, NONE]
        : [b.ai.ai_ok, b.ai.ai_warn, b.ai.ai_flag, { ...NONE, label: "No AI estimate" }];
  return list.map(({ color, label }) => ({ color, label }));
}
