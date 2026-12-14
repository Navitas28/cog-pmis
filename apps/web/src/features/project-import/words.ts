import { type ClassifyIssueKind, inSentence, type OutlineRole, type ProjectImportConversionFailure, type ProjectImportResult, type ProjectImportStatus, type ProjectImportView, withLabels } from "@pmis/shared";

type L = (key: string, form?: "one" | "many" | "short") => string;

/** The files a project import reads (ADR 0025): MS Project and Primavera P6. */
export const SCHEDULE_EXTENSIONS = [".mpp", ".mpx", ".xml", ".xer"] as const;

/** What an outline role is called, from the labels. */
export function roleLabel(role: OutlineRole, L: L): string {
  switch (role) {
    case "boq_group":
      return L("boq_group");
    case "boq_item":
      return L("boq_item");
    case "sub_item":
      return L("sub_item");
    case "location":
      return L("location");
    case "activity_only":
      return `${L("activity")} only`;
  }
}

/**
 * Counts in words, from the labels: "2 BOQ groups and 3 BOQ items". Kinds there are none of are left out; when there
 * is nothing at all, the last kind says so ("0 BOQ items").
 */
export function countsInWords(counts: readonly (readonly [key: string, n: number])[], L: L): string {
  const word = ([key, n]: readonly [string, number]) => `${n} ${inSentence(L(key, n === 1 ? "one" : "many"))}`;
  const some = counts.filter(([, n]) => n > 0);
  if (!some.length) return counts.length ? word(counts[counts.length - 1]!) : "";
  const words = some.map(word);
  return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Pastel chip colours per role, so a level's role reads at a glance down the outline. */
export const ROLE_CHIP: Record<OutlineRole, string> = {
  boq_group: "bg-violet-100 text-violet-800",
  boq_item: "bg-brand-50 text-brand-700",
  sub_item: "bg-sky-50 text-sky-700",
  location: "bg-emerald-50 text-emerald-700",
  activity_only: "bg-slate-100 text-slate-600",
};

/** What each kind of issue is called, and what it means for the person. */
export function issueKindWords(kind: ClassifyIssueKind, L: L): { title: string; body: string } {
  const loc = inSentence(L("location", "many"));
  switch (kind) {
    case "possible_typo":
      return { title: "Possible typos", body: `Names that look like a misspelt ${inSentence(L("location"))}. Work is placed at the name they most likely mean when that location is in the tree, otherwise they are kept as written; fix them in the file if they are typos.` };
    case "duplicate_name":
      return { title: "Repeated names", body: "Different lines with the same name. They are kept apart." };
    case "merged_names":
      return { title: "Names taken as one", body: `Names that differ only slightly and are taken as the same ${inSentence(L("location"))}.` };
    case "boq_only_line":
      return { title: `${L("boq")}-only lines`, body: `Lines that look like ${L("boq")} lines with no work of their own on the ${inSentence(L("schedule"))}.` };
    case "several_locations":
      return { title: `Several ${loc} in one name`, body: `Names that mention more than one ${inSentence(L("location"))}.` };
    case "range":
      return { title: "Ranges", body: `Names that span ${loc}, placed at the lower end.` };
    case "no_location":
      return { title: `No ${inSentence(L("location"))}`, body: `Lines whose name names no known ${inSentence(L("location"))}.` };
  }
}

/** The step of a commit, as people call it. */
export function stepLabel(entity: NonNullable<ProjectImportResult["failure"]>["entity"], L: L): string {
  switch (entity) {
    case "project":
      return `Creating the ${inSentence(L("project"))}`;
    case "location_node":
      return L("location", "many");
    case "boq_item":
      return L("boq_item", "many");
    case "activity":
      return L("activity", "many");
    case "calendar":
      return "Calendar";
    case "baseline":
      return `${L("baseline")} 1`;
  }
}

/** A project import's status in the list of past imports. */
export const STATUS_WORDS: Record<ProjectImportStatus, { label: string; tone: "neutral" | "brand" | "ok" | "warn" | "bad" }> = {
  uploaded: { label: "In progress", tone: "brand" },
  previewed: { label: "Ready to create", tone: "brand" },
  committing: { label: "Creating", tone: "brand" },
  committed: { label: "Created", tone: "ok" },
  reverted: { label: "Reverted", tone: "neutral" },
  failed: { label: "Failed", tone: "bad" },
};

export const WEEKDAY_SHORT: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

/**
 * When the next attempt at reaching the schedule converter starts, and which of how many it is: "Trying again in 27
 * seconds (attempt 2 of 4)." Seconds up to two minutes, then minutes, rounded up; "now" once due or running.
 */
export function retryLine(retry: NonNullable<ProjectImportView["retry"]>, now: number): string {
  const left = retry.at ? Math.ceil((Date.parse(retry.at) - now) / 1000) : 0;
  const when = left <= 0 ? "now" : left < 120 ? `in ${left} ${left === 1 ? "second" : "seconds"}` : `in ${Math.ceil(left / 60)} minutes`;
  return `Trying again ${when} (attempt ${retry.attempt} of ${retry.attempts}).`;
}

/** "The schedule converter is not running", with the company's word for a schedule. */
export function converterDownTitle(L: L): string {
  return withLabels("The {schedule} converter is not running", (k, f) => L(k, f));
}

/** The title and text of a file that was not read: the converter not running is not a problem of the file. */
export function convertFailedWords(kind: ProjectImportConversionFailure | null, error: string | null, L: L): { title: string; body: string } {
  if (kind === "converter_unavailable") return { title: converterDownTitle(L), body: "MS Project .mpp and .mpx and Primavera files need it. Upload MS Project XML, or try again later." };
  return { title: "The file could not be read", body: error ?? "Check that it is an MS Project or Primavera P6 file." };
}
