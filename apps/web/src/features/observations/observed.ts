import type { ObservationRow } from "@/lib/types";

/** How an observation is drawn on maps: the AI estimate (solid), waiting for review (outlined), or out of date (grey). */
export type ObservationTone = "shown" | "review" | "stale";
export const observationTone = (o: Pick<ObservationRow, "status" | "stale">): ObservationTone => (o.stale ? "stale" : o.status === "shown" || o.status === "accepted" ? "shown" : "review");

/** What was observed, for titles: the item of the allocation, else the activity. */
export const observedWork = (o: Pick<ObservationRow, "itemCode" | "itemName" | "activityWbs" | "activityName">) =>
  o.itemCode !== null ? `${o.itemCode} ${o.itemName ?? ""}`.trim() : `${o.activityWbs ?? ""} ${o.activityName ?? ""}`.trim();
