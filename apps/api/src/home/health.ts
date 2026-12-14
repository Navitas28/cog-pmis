import type { HealthReason, ProjectHealth, Settings } from "@pmis/shared";
import { baselineWithoutValue, hasPlan, type PlanFacts } from "../schedule/plan-facts";

export interface HealthFacts {
  /** Planned progress to date, weighted by the active baseline's value; null when there is nothing to weigh it by. */
  plannedPercent: number | null;
  achievedPercent: number;
  /** At least one leaf BOQ item has both a quantity and a rate. */
  hasPricedItems: boolean;
  /** The plan and its value, as the baseline_no_value gap rule reads them (planFacts). */
  plan: PlanFacts;
}

/**
 * Project status (domain model 19) from how far achieved progress trails planned progress to date, in points, against
 * the project's thresholds. A project without a dated baseline has no plan. A dated baseline needs value to weigh
 * planned progress by; until it has some the status is no_value with the first missing step as the reason, and never
 * reads on track off a planned percent of 0.
 */
export function projectHealth(a: HealthFacts, t: Pick<Settings, "statusDelayedPts" | "statusCriticalPts">): { health: ProjectHealth; reason: HealthReason | null } {
  if (!hasPlan(a.plan)) return { health: "no_plan", reason: null };
  const missing: HealthReason | null = !a.hasPricedItems
    ? "no_priced_items"
    : !a.plan.hasAllocatedValue
      ? "no_allocations"
      : baselineWithoutValue(a.plan) !== false || a.plannedPercent === null
        ? "baseline_no_value"
        : null;
  if (missing) return { health: "no_value", reason: missing };
  const gap = a.plannedPercent! - a.achievedPercent;
  if (gap > t.statusCriticalPts + 1e-9) return { health: "critical", reason: null };
  if (gap > t.statusDelayedPts + 1e-9) return { health: "delayed", reason: null };
  return { health: "on_track", reason: null };
}
