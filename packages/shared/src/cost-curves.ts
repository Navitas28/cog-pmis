/**
 * Cost loading curves (domain model 11): how an activity's value is spread over its planned dates.
 * Set per activity or per item category; frozen per allocation when a baseline is frozen (ADR 0005).
 */
export const COST_CURVES = ["linear", "front_loaded", "back_loaded", "s_curve"] as const;
export type CostCurve = (typeof COST_CURVES)[number];

export const COST_CURVE_LABELS: Record<CostCurve, string> = {
  linear: "Linear",
  front_loaded: "Front-loaded",
  back_loaded: "Back-loaded",
  s_curve: "S-shaped",
};

export const COST_CURVE_HINTS: Record<CostCurve, string> = {
  linear: "The same value every day",
  front_loaded: "Most of the value early, tapering off",
  back_loaded: "Little value early, most towards the finish",
  s_curve: "Slow start, fast middle, slow finish",
};

/**
 * Share of the value planned once a share t (0 to 1) of the activity's time has passed.
 * Front-loaded and back-loaded are the two halves of a triangle; S-shaped is a smooth step, so the daily value peaks
 * at the middle.
 */
export function costCurveShare(curve: CostCurve, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  switch (curve) {
    case "front_loaded":
      return 1 - (1 - x) ** 2;
    case "back_loaded":
      return x ** 2;
    case "s_curve":
      return x * x * (3 - 2 * x);
    default:
      return x;
  }
}

/** Normalises a BOQ item category for matching against category curves: trimmed, lower case. */
export const categoryKey = (category: string) => category.trim().toLowerCase();
