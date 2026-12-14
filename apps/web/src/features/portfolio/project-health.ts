import { type HealthReason, inSentence, PROJECT_HEALTH, type ProjectHealth, withLabels, withLabelsAndName } from "@pmis/shared";

type Label = (key: string, form?: "one" | "many" | "short") => string;

/** The first missing step of each no_value reason (domain model 19). {name} is the active baseline's name. */
const STEP: Record<HealthReason, string> = {
  no_priced_items: "Add rates and quantities to the {boq_item:many}.",
  no_allocations: "Assign {boq_item:many} to {location:many}.",
  baseline_no_value: "Save a new {baseline}: {name} has no value.",
};

type Status = { health: ProjectHealth; healthReason: HealthReason | null; baselineName: string | null };

/** Why a project has no value yet, as the first step to take: "Assign BOQ items to locations." Null for the other states. */
export function healthStep(p: Status, L: Label): string | null {
  if (p.health !== "no_value" || !p.healthReason) return null;
  return withLabelsAndName(STEP[p.healthReason], (k, f) => L(k, f), p.baselineName ?? "");
}

/** The step with where to fix it, for the status pill and the "Planned today" figure. Null for the other states. */
export function healthNote(p: Status, L: Label): string | null {
  const step = healthStep(p, L);
  return step && `${step} ${withLabels("See {project} setup.", (k, f) => L(k, f))}`;
}

/** The states that are a status of progress: always counted, even at 0. */
const STATUSES: readonly ProjectHealth[] = ["on_track", "delayed", "critical"];

/** "2 on track", "1 delayed", "0 critical", then the states without a status only when a project is in them. */
export function healthCounts(health: readonly ProjectHealth[], L: Label): string[] {
  const count = (h: ProjectHealth) => health.filter((x) => x === h).length;
  const shown = PROJECT_HEALTH.filter((h) => STATUSES.includes(h) || count(h) > 0);
  return shown.map((h) => `${count(h)} ${inSentence(L(h))}`);
}

type CardDate = { date: string | null; fromSchedule: boolean };

/**
 * The start and finish on a project's card: the project's own dates, else the earliest planned start and latest
 * planned finish of its schedule (a schedule imported into a project created without dates), marked as such.
 */
export function cardDates(p: { startDate: string | null; endDate: string | null; scheduleStart: string | null; scheduleFinish: string | null }): { start: CardDate; finish: CardDate } {
  const pick = (own: string | null, schedule: string | null): CardDate => (own ? { date: own, fromSchedule: false } : { date: schedule, fromSchedule: schedule !== null });
  return { start: pick(p.startDate, p.scheduleStart), finish: pick(p.endDate, p.scheduleFinish) };
}
