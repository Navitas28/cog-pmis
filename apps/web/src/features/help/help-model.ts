/**
 * Pure logic of the help module (ADR 0028, ADR 0029): which guides go where, which steps a page's "?" opens, where a
 * link inside a guide leads, and the checklist rules. The screens in this folder only draw what these return.
 */
import {
  HELP_CHECKLIST_STATUSES,
  HELP_TRACKS,
  type HelpChecklistEntry,
  helpChecklistInputSchema,
  type HelpChecklistStatus,
  type HelpGuideSummary,
  type HelpRouteMap,
  type HelpStepId,
  type HelpTrack,
} from "@pmis/shared";

/** Track names as testers read them. Help is for internal testers, so these are fixed English, not labels. */
export const TRACK_TITLES: Record<HelpTrack, string> = {
  walkthrough: "Walkthrough",
  "project-import": "Project import",
  "3d-space": "3D space",
  role: "Role guides",
  reference: "Reference",
};

export const TRACK_SUBTITLES: Record<HelpTrack, string> = {
  walkthrough: "One test company, one building project from empty to billed, then a road project. Run the steps in order.",
  "project-import": "A project made from a customer's schedule file, its data gaps and a revert. Run it on its own fresh company.",
  "3d-space": "The 3D view of a building and of a road.",
  role: "What each role does, sees and may not do.",
  reference: "How to start, and the known gaps that are not bugs.",
};

export interface GuideGroup {
  track: HelpTrack;
  guides: HelpGuideSummary[];
}

/** Guides grouped by track, in track order; steps in id order, other guides in the order the API lists them. */
export function groupGuidesByTrack(guides: readonly HelpGuideSummary[]): GuideGroup[] {
  return HELP_TRACKS.map((track) => {
    const inTrack = guides.filter((g) => g.track === track);
    const steps = inTrack.filter((g) => g.stepId !== null).sort((a, b) => compareStepIds(a.stepId!, b.stepId!));
    const others = inTrack.filter((g) => g.stepId === null);
    return { track, guides: [...others, ...steps] };
  }).filter((g) => g.guides.length > 0);
}

/** "05" before "06" before "06b" before "07". */
export function compareStepIds(a: HelpStepId, b: HelpStepId): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The step before and after a step guide, over every step in id order (the tracks follow each other). */
export function stepNeighbours(guides: readonly HelpGuideSummary[], slug: string): { prev: HelpGuideSummary | null; next: HelpGuideSummary | null } {
  const steps = guides.filter((g) => g.stepId !== null).sort((a, b) => compareStepIds(a.stepId!, b.stepId!));
  const i = steps.findIndex((g) => g.slug === slug);
  if (i < 0) return { prev: null, next: null };
  return { prev: steps[i - 1] ?? null, next: steps[i + 1] ?? null };
}

/**
 * A router path as the guides write it: index routes and layouts without the trailing slash
 * (`/projects/$projectId/` is `/projects/$projectId`), the root as `/`.
 */
export function normaliseRoutePath(fullPath: string): string {
  const trimmed = fullPath.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

/** The step guides a page's "?" lists: the steps whose front matter names the page's route, in id order. */
export function stepsForRoute(map: HelpRouteMap | undefined, guides: readonly HelpGuideSummary[] | undefined, fullPath: string | undefined): HelpGuideSummary[] {
  if (!map || !guides || !fullPath) return [];
  const ids = map[normaliseRoutePath(fullPath)] ?? [];
  const byId = new Map(guides.filter((g) => g.stepId !== null).map((g) => [g.stepId!, g]));
  return [...new Set(ids)]
    .sort(compareStepIds)
    .map((id) => byId.get(id))
    .filter((g): g is HelpGuideSummary => g !== undefined);
}

/** Where a link inside a guide leads. */
export type GuideLink =
  | { kind: "guide"; slug: string; hash: string | null }
  | { kind: "anchor"; hash: string }
  /** An http, https or mailto address: the only ones a guide may link outside the app. */
  | { kind: "external"; href: string }
  /** A file of the repository outside docs/guides (an ADR, the shortcuts): not served, so not a link. */
  | { kind: "repo"; path: string }
  /** Any other scheme (javascript:, data:, vbscript:, file:...) or a protocol-relative //host: plain text, never a link. */
  | { kind: "text" };

/** The schemes a guide may link to outside the app; anything else with a scheme is never a link. */
const EXTERNAL_LINK = /^(?:https?|mailto):/i;
/** A scheme (RFC 3986), after the control characters and spaces a browser would drop from it. */
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** A path segment of a link, decoded; a malformed escape stays as written rather than breaking the page. */
function decodeSegment(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Folder of a guide inside the repository: step files live in docs/guides/walkthrough, the others in docs/guides. */
function guideFolder(guide: Pick<HelpGuideSummary, "stepId">): string[] {
  return guide.stepId !== null ? ["docs", "guides", "walkthrough"] : ["docs", "guides"];
}

/**
 * Reads a relative link written in a guide (`05-boq-import.md`, `../known-gaps.md#boq`, `../../shortcuts.md`) as the
 * guide's own folder sees it. Guides become /help pages; anything else in the repository stays plain text. Only
 * http, https and mailto leave the app; every other scheme is plain text, so this is the one place that keeps a
 * `javascript:` link out of a guide page (GuideMarkdown hands it the raw href).
 * `knownSlugs`, when given, keeps a link to a guide that does not exist from becoming a dead page.
 */
export function resolveGuideLink(href: string, from: Pick<HelpGuideSummary, "stepId">, knownSlugs?: ReadonlySet<string>): GuideLink {
  if (EXTERNAL_LINK.test(href)) return { kind: "external", href };
  // eslint-disable-next-line no-control-regex
  const bare = href.replace(/[\u0000-\u0020\u007f]/g, "");
  if (ANY_SCHEME.test(bare) || /^[/\\]{2}/.test(bare)) return { kind: "text" };
  if (href.startsWith("#")) return { kind: "anchor", hash: href.slice(1) };
  const hashAt = href.indexOf("#");
  const pathPart = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? null : href.slice(hashAt + 1) || null;

  const segments = href.startsWith("/") ? [] : guideFolder(from);
  for (const part of pathPart.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") segments.pop();
    else segments.push(decodeSegment(part));
  }
  const path = segments.join("/");
  const guide = /^docs\/guides\/(?:walkthrough\/)?([^/]+)\.md$/.exec(path);
  if (guide && !guide[1]!.startsWith("_") && (!knownSlugs || knownSlugs.has(guide[1]!))) return { kind: "guide", slug: guide[1]!, hash };
  return { kind: "repo", path };
}

/** A heading's anchor the way GitHub makes it, so `domain-model.md#12-progress-model` style links and our own agree. */
export function headingId(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export const STATUS_TITLES: Record<HelpChecklistStatus, string> = {
  not_started: "Not started",
  passed: "Passed",
  failed: "Failed",
  blocked: "Blocked",
};

/** One colour per status, used by the checklist control, the progress bar and the team grid alike. */
export const STATUS_STYLE: Record<HelpChecklistStatus, { dot: string; cell: string; badge: "neutral" | "ok" | "bad" | "warn" }> = {
  not_started: { dot: "bg-slate-300", cell: "bg-slate-100", badge: "neutral" },
  passed: { dot: "bg-green-600", cell: "bg-green-600", badge: "ok" },
  failed: { dot: "bg-red-500", cell: "bg-red-500", badge: "bad" },
  blocked: { dot: "bg-amber-400", cell: "bg-amber-400", badge: "warn" },
};

/** The message to show beside the note, or null when the entry can be saved (the API applies the same schema). */
export function checklistNoteError(status: HelpChecklistStatus, note: string): string | null {
  const parsed = helpChecklistInputSchema.safeParse({ status, note: note.trim() === "" ? null : note });
  if (parsed.success) return null;
  return parsed.error.issues[0]?.message ?? "Check the note";
}

/** Whether a status asks for a note. */
export function needsNote(status: HelpChecklistStatus): boolean {
  return checklistNoteError(status, "") !== null;
}

export type StatusCounts = Record<HelpChecklistStatus, number>;

/** How many steps are at each status. */
export function countStatuses(entries: readonly Pick<HelpChecklistEntry, "status">[]): StatusCounts {
  const counts = Object.fromEntries(HELP_CHECKLIST_STATUSES.map((s) => [s, 0])) as StatusCounts;
  for (const e of entries) counts[e.status] += 1;
  return counts;
}
