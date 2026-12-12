import { formatChainageRange } from "@pmis/shared";
import type { ObservationRow } from "@/lib/types";

/** How an observation is drawn on maps: shown or accepted (solid), waiting for review (outlined), or out of date (grey). */
export type ObservationTone = "shown" | "review" | "stale";
export const observationTone = (o: Pick<ObservationRow, "status" | "stale">): ObservationTone => (o.stale ? "stale" : o.status === "pending_review" ? "review" : "shown");

/** Only a percent of an allocation is its AI estimate: not one of an activity alone, nor one of a range. */
export const isEstimate = (o: Pick<ObservationRow, "allocationId" | "percentOfRange">) => o.allocationId !== null && !o.percentOfRange;

/** What was observed, for titles: the item of the allocation, else the activity. */
export const observedWork = (o: Pick<ObservationRow, "itemCode" | "itemName" | "activityWbs" | "activityName">) =>
  o.itemCode !== null ? `${o.itemCode} ${o.itemName ?? ""}`.trim() : `${o.activityWbs ?? ""} ${o.activityName ?? ""}`.trim();

/** The observed stretch, with the side when the work is on one side only: "1+000 to 1+500 LHS". */
export const observedRange = (o: Pick<ObservationRow, "fromChainage" | "toChainage" | "side">) =>
  o.fromChainage === null || o.toChainage === null ? null : formatChainageRange(Number(o.fromChainage), Number(o.toChainage), o.side);

/**
 * What accepting an observation that gives a percent of its range does to coverage (ADR 0006 revision 2): 100 adds the
 * stretch, 0 removes it. Null for an observation of the whole work. `agrees` when the site's coverage already matches,
 * so accepting records nothing.
 */
export function rangeEffect(o: Pick<ObservationRow, "percentOfRange" | "rangeAgrees" | "estimatedPercent" | "fromChainage" | "toChainage" | "side">) {
  const range = observedRange(o);
  if (!o.percentOfRange || range === null) return null;
  const action = o.estimatedPercent === 100 ? ("add" as const) : ("remove" as const);
  return { action, range, agrees: o.rangeAgrees === true };
}
