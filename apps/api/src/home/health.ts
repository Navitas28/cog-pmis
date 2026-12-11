import { HEALTH_CRITICAL_PTS, HEALTH_DELAYED_PTS, type ProjectHealth } from "@pmis/shared";

/** Project status (domain model 19) from how far achieved progress trails planned progress to date, in points. */
export function projectHealth(a: { plannedPercent: number | null; achievedPercent: number }): ProjectHealth {
  if (a.plannedPercent === null) return "no_plan";
  const gap = a.plannedPercent - a.achievedPercent;
  if (gap > HEALTH_CRITICAL_PTS + 1e-9) return "critical";
  if (gap > HEALTH_DELAYED_PTS + 1e-9) return "delayed";
  return "on_track";
}
