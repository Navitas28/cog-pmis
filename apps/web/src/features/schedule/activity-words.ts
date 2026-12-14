/** Words of an activity row on the schedule screen, kept pure so they are tested without the page. */
import { formatPercent } from "@/lib/format";
import type { ActivityRow } from "@/lib/types";

/**
 * Why late work is late when its own progress is not the reason: the predecessor whose link pushed it past its plan
 * (ADR 0014). Null when it is on time, early or done, or nothing pushed it (it is late on its own).
 */
export function delayReason(r: Pick<ActivityRow, "status" | "delayDays" | "pushedBy">): string | null {
  if (r.status === "done" || r.delayDays === null || r.delayDays <= 0 || !r.pushedBy) return null;
  return `Pushed by ${r.pushedBy}`;
}

/**
 * The planned percent of a row without linked value. The project's planned percent is weighted by value, so a row
 * that falls back to time says so ("Planned 1% by time"), and the two figures are not read as the same measure.
 */
export function plannedLine(r: Pick<ActivityRow, "isSummary" | "plannedPercent" | "plannedBasis">): string {
  const planned = `Planned ${formatPercent(r.plannedPercent, 0)}${r.plannedBasis === "time" ? " by time" : ""}`;
  return r.isSummary ? planned : `Not linked · ${planned}`;
}
