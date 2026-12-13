import { aiVarianceLevel, type Settings } from "@pmis/shared";

export type AiThreshold = Pick<Settings, "aiVarianceThresholdPts">;

/**
 * Reported minus AI estimate, in points, said as where the site stands against the AI (domain model 12.4):
 * "Site 31.5 pts below AI", "Site 12.0 pts above AI", or "Matches AI" when it rounds to 0.0.
 * `site` is the label of the site team, from the label helper.
 */
export function aiVarianceText(variance: number, site: string): string {
  const pts = Number(Math.abs(variance).toFixed(1));
  if (pts === 0) return "Matches AI";
  return `${site} ${pts.toFixed(1)} pts ${variance > 0 ? "above" : "below"} AI`;
}

/**
 * Tone of the difference against the project's variance threshold. Neither direction is wrong in itself, so the
 * colour says how much a check is needed, not which side is bad: amber at the threshold (check it), neutral from
 * half of it, green below that.
 */
export function aiVarianceTone(variance: number, settings: AiThreshold): "warn" | "neutral" | "ok" {
  return TONE[aiVarianceLevel(variance, settings)];
}

const TONE = { flag: "warn", warn: "neutral", ok: "ok" } as const;
