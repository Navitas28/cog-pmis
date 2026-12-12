import type { ForecastBasis } from "@pmis/shared";

/** Colour of each forecast basis, strongest evidence darkest (ADR 0015). */
export const BASIS_COLOR: Record<ForecastBasis, string> = { certified: "#15803d", billed: "#0e7490", measured_not_billed: "#d97706", planned: "#a1a1aa" };
