/**
 * Help module contracts (docs/help-module-plan.md, ADR 0028, ADR 0029): tester guides, sample files and the test
 * checklist. Every endpoint below answers only users of a test company (`tenants.test`); everyone else gets 404.
 *
 * Endpoints, all under /api/v1 and all behind the test-company guard:
 * - GET  help/guides                      -> HelpGuideSummary[] (every guide, README first, steps in id order)
 * - GET  help/guides/:slug                -> HelpGuide (one guide with its Markdown body)
 * - GET  help/search?q=                   -> HelpSearchHit[] (at most 20, best first; q is 2 to 100 characters)
 * - GET  help/routes                      -> HelpRouteMap (web route path to the step ids whose "?" it opens)
 * - GET  help/samples                     -> HelpSample[] (the allow-listed sample files)
 * - GET  help/samples/:name               -> the file itself, as an attachment
 * - GET  help/checklist                   -> HelpChecklist (the caller's own progress)
 * - PUT  help/checklist/:stepId           -> HelpChecklistEntry (body: helpChecklistInputSchema)
 * - GET  help/checklist/team              -> HelpTeamProgress (admins of the test company only: the test lead view)
 *
 * Conventions, the same as the other responses: instants are ISO 8601.
 */
import { z } from "zod";

/** Which set of guides a guide belongs to. `role` and `reference` are the single-file guides beside the walkthrough. */
export const HELP_TRACKS = ["walkthrough", "project-import", "3d-space", "role", "reference"] as const;
export type HelpTrack = (typeof HELP_TRACKS)[number];

/** Track of a walkthrough step file, as written in its front matter. */
export const HELP_STEP_TRACKS = ["walkthrough", "project-import", "3d-space"] as const;
export type HelpStepTrack = (typeof HELP_STEP_TRACKS)[number];

/** The fixed sections of a step file, as level-two headings in this order (ADR 0029). */
export const HELP_STEP_SECTIONS = ["Goal", "Role", "Actions", "What you should see", "Checks", "Why", "Known gaps"] as const;

/** A step id: two digits and an optional lowercase letter, for example "05" or "06b". Permanent once published. */
export const helpStepIdSchema = z.string().regex(/^[0-9]{2}[a-z]?$/, "A step id is two digits and an optional letter");
export type HelpStepId = z.infer<typeof helpStepIdSchema>;

/** Front matter of a step file in docs/guides/walkthrough. */
export const helpStepFrontMatterSchema = z.object({
  id: helpStepIdSchema,
  title: z.string().min(1).max(120),
  track: z.enum(HELP_STEP_TRACKS),
  /** Web route paths as in apps/web/src/router.tsx, without a trailing slash, for example /projects/$projectId/boq. */
  routes: z.array(z.string().regex(/^\/[^\s]*$/).refine((r) => r === "/" || !r.endsWith("/"), "No trailing slash")).default([]),
});
export type HelpStepFrontMatter = z.infer<typeof helpStepFrontMatterSchema>;

export interface HelpGuideSummary {
  /** URL key: the file name without .md, for example "05-boq-import", "director", "known-gaps", "README". */
  slug: string;
  title: string;
  track: HelpTrack;
  /** Set for walkthrough step files only. */
  stepId: HelpStepId | null;
}

export interface HelpGuide extends HelpGuideSummary {
  /** The Markdown body without front matter. Links between guides stay relative file links (`05-boq-import.md`). */
  markdown: string;
  routes: string[];
}

export interface HelpSearchHit {
  slug: string;
  title: string;
  stepId: HelpStepId | null;
  /** The level-two heading the match is under, or null when it is above the first heading. */
  section: string | null;
  /** Plain text around the match, at most about 200 characters. */
  excerpt: string;
}

/** Route path to step ids, in id order. Several steps may share a route. */
export type HelpRouteMap = Record<string, HelpStepId[]>;

export interface HelpSample {
  /** File name in docs/samples, also its download key. */
  name: string;
  description: string;
  sizeBytes: number;
  /** Slugs of the guides that use it. */
  usedBy: string[];
}

/** Checklist state of one step for one tester. */
export const HELP_CHECKLIST_STATUSES = ["not_started", "passed", "failed", "blocked"] as const;
export type HelpChecklistStatus = (typeof HELP_CHECKLIST_STATUSES)[number];

export const helpChecklistInputSchema = z.object({
  status: z.enum(HELP_CHECKLIST_STATUSES),
  /** What went wrong or what blocked the step; required for failed and blocked. */
  note: z.string().trim().max(2000).nullable().default(null),
}).refine((v) => v.status === "passed" || v.status === "not_started" || (v.note !== null && v.note.length > 0), {
  message: "Say what failed or what blocked the step",
  path: ["note"],
});
export type HelpChecklistInput = z.infer<typeof helpChecklistInputSchema>;

export interface HelpChecklistEntry {
  stepId: HelpStepId;
  status: HelpChecklistStatus;
  note: string | null;
  /** When the tester last set it; null for a step never touched. */
  updatedAt: string | null;
}

/** The caller's checklist: one entry per current step, in id order; steps never touched read not_started. */
export interface HelpChecklist {
  entries: HelpChecklistEntry[];
}

export interface HelpTeamProgress {
  /** Current step ids in order, the columns of the test lead view. */
  stepIds: HelpStepId[];
  testers: {
    identityId: string;
    name: string;
    role: string;
    counts: Record<HelpChecklistStatus, number>;
    entries: HelpChecklistEntry[];
  }[];
}
