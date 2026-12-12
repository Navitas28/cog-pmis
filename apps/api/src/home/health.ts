import type { ProjectHealth, Settings } from "@pmis/shared";

/** Project status (domain model 19) from how far achieved progress trails planned progress to date, in points, against the project's thresholds. */
export function projectHealth(a: { plannedPercent: number | null; achievedPercent: number }, t: Pick<Settings, "statusDelayedPts" | "statusCriticalPts">): ProjectHealth {
  if (a.plannedPercent === null) return "no_plan";
  const gap = a.plannedPercent - a.achievedPercent;
  if (gap > t.statusCriticalPts + 1e-9) return "critical";
  if (gap > t.statusDelayedPts + 1e-9) return "delayed";
  return "on_track";
}
