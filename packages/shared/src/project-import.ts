/**
 * A project import (ADR 0026, domain model 20.5): one schedule file becomes a whole project skeleton. Request inputs
 * and the views the API answers with, shared by the API and the web wizard. The same schemas check the jsonb the API
 * stores (outline roles, calendar, summary), so a stored shape that drifts fails loudly instead of reaching a screen.
 */
import { z } from "zod";
import type { ImportBatchView } from "./imports.js";
import { WEEKDAYS } from "./settings.js";
import { VERTICAL_KEYS } from "./verticals.js";

/**
 * Where a project import is:
 * - uploaded: the file is stored and being converted in a background job; when `converted` is true and the file holds
 *   several projects, it waits for the person to pick one (`PUT .../project`).
 * - previewed: the preview is ready; outline roles may be changed, then the import committed.
 * - committing: the commit job is creating the project.
 * - committed: the project exists with its locations, draft BOQ items, activities, calendar and baseline 1.
 * - reverted: the commit was undone and the project archived.
 * - failed: the conversion or the commit failed (`error` says why). After a failed conversion, upload again; after a
 *   failed commit nothing was kept, and the import can be committed again (after changing roles, say).
 */
/**
 * The status of a project that is kept only for the record (domain model 20.5): reverting its project import archives
 * it. An archived project is left out of the project list, the portfolio and its counts, nothing in it changes, and
 * its code stays reserved. A direct link still opens it, saying it is archived.
 */
export const ARCHIVED_PROJECT_STATUS = "archived";

export const PROJECT_IMPORT_STATUSES = ["uploaded", "previewed", "committing", "committed", "reverted", "failed"] as const;
export type ProjectImportStatus = (typeof PROJECT_IMPORT_STATUSES)[number];

/** What an outline level or branch stands for (ADR 0026). */
export const OUTLINE_ROLES = ["boq_group", "boq_item", "sub_item", "location", "activity_only"] as const;
export type OutlineRole = (typeof OUTLINE_ROLES)[number];

/** Issues the classifier shows; each says what the import does with the lines, and the file is never changed. */
export const CLASSIFY_ISSUE_KINDS = ["duplicate_name", "merged_names", "possible_typo", "range", "several_locations", "boq_only_line", "no_location"] as const;
export type ClassifyIssueKind = (typeof CLASSIFY_ISSUE_KINDS)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** The project to create, sent as multipart form fields next to the file on `POST /project-imports`. */
export const projectImportCreateInput = z
  .object({
    code: z.string().trim().min(1).max(30),
    name: z.string().trim().min(1).max(200),
    vertical: z.enum(VERTICAL_KEYS),
    customerPartyId: z.string().uuid().optional(),
    newCustomerName: z.string().trim().min(1).max(200).optional(),
    city: z.string().trim().max(100).optional(),
    /** Left out: the schedule's own start and finish. */
    startDate: isoDate.optional(),
    endDate: isoDate.optional(),
  })
  .strict()
  .refine((v) => !(v.startDate && v.endDate) || v.endDate > v.startDate, { message: "Finish date must be after start date", path: ["endDate"] })
  .refine((v) => !(v.customerPartyId && v.newCustomerName), { message: "Choose a customer or name a new one, not both", path: ["newCustomerName"] });
export type ProjectImportCreateInput = z.infer<typeof projectImportCreateInput>;

/** `PUT /project-imports/:id/project`: the project of a file that holds several, by its key in `projects`. */
export const projectImportPickInput = z.object({ projectKey: z.string().min(1).max(200) }).strict();
export type ProjectImportPickInput = z.infer<typeof projectImportPickInput>;

/**
 * `PUT /project-imports/:id/roles`: the person's outline role choices, replacing the ones before. A level role applies
 * to every node at that outline level (1 is the top). A branch role applies inside the branch whose top node has the
 * outline number `under`: to that node itself when `level` is left out, else to every node of that level below it.
 * The deepest branch wins, then the level, then the proposal.
 */
export const roleOverridesInput = z
  .object({
    levels: z.record(z.string().regex(/^\d{1,2}$/, "Levels are numbers from 1"), z.enum(OUTLINE_ROLES)).default({}),
    branches: z
      .array(z.object({ under: z.string().min(1).max(200), level: z.number().int().min(1).max(99).optional(), role: z.enum(OUTLINE_ROLES) }).strict())
      .max(500)
      .default([]),
  })
  .strict();
export type RoleOverridesInput = z.infer<typeof roleOverridesInput>;

/** The working week and holidays read from the file's project calendar. */
export const projectImportCalendarSchema = z.object({
  /** The calendar's name in the file. */
  name: z.string(),
  workdays: z.array(z.enum(WEEKDAYS)),
  holidays: z.array(z.object({ date: isoDate, name: z.string() })),
  hoursPerDay: z.number(),
  /** Holidays beyond the most a company calendar keeps, left out. */
  holidaysLeftOut: z.number().int().min(0),
});
export type ProjectImportCalendar = z.infer<typeof projectImportCalendarSchema>;

const issueSchema = z.object({ kind: z.enum(CLASSIFY_ISSUE_KINDS), severity: z.enum(["warning", "note"]), message: z.string(), activityIds: z.array(z.string()) });
export type ProjectImportIssue = z.infer<typeof issueSchema>;

/** One project of the file, offered when the file holds several. */
export const projectImportFileProjectSchema = z.object({ key: z.string(), code: z.string().nullable(), name: z.string(), activities: z.number().int() });
export type ProjectImportFileProject = z.infer<typeof projectImportFileProjectSchema>;

/** What a commit would create, as the preview shows it. Counts come from the same tables the commit imports. */
export const projectImportPreviewSchema = z.object({
  levels: z.array(z.object({ level: z.number().int(), role: z.enum(OUTLINE_ROLES), proposed: z.enum(OUTLINE_ROLES), nodeCount: z.number().int(), locatedCount: z.number().int() })),
  /** Every node of the file's outline with the role it got; `activityId` null for a P6 WBS node. */
  outline: z.array(
    z.object({
      key: z.string(),
      parentKey: z.string().nullable(),
      activityId: z.string().nullable(),
      outlineNumber: z.string(),
      level: z.number().int(),
      name: z.string(),
      role: z.enum(OUTLINE_ROLES),
      roleSource: z.enum(["proposed", "level", "branch"]),
    }),
  ),
  /** The location tree to create, parents first; `added` for nodes added to complete the vertical's tree. */
  locations: z.array(z.object({ code: z.string(), name: z.string(), nodeType: z.string(), parentCode: z.string().nullable(), added: z.boolean() })),
  /** Draft BOQ items: code and name only, no unit, quantity or rate. */
  boqItems: z.array(z.object({ code: z.string(), name: z.string(), parentCode: z.string().nullable(), role: z.enum(["boq_group", "boq_item", "sub_item"]) })),
  activities: z.object({
    count: z.number().int(),
    summaries: z.number().int(),
    /** Activities that will be placed at a location or linked to BOQ items, as pending linked work. */
    linked: z.number().int(),
  }),
  /** Links between activities (predecessors). */
  links: z.number().int(),
  issues: z.array(issueSchema),
  /** Warnings of the file reader, as the converter gave them. */
  fileWarnings: z.array(z.string()),
  /** null when the file's calendar has no working week: the company's schedule calendar stays. */
  calendar: projectImportCalendarSchema.nullable(),
  baseline: z.object({ present: z.boolean(), name: z.string().nullable() }),
  /** The project's start and finish when the person gave none: the schedule's own. */
  dates: z.object({ start: isoDate.nullable(), finish: isoDate.nullable() }),
  /** What the import assumes rather than reads, for people to check. */
  inferred: z.array(z.object({ key: z.enum(["baseline_from_planned_dates", "baseline_from_file", "calendar_from_file", "calendar_kept", "locations_added", "floor_ranges", "root_placements", "schedule_started", "dates_from_file"]), count: z.number().int(), message: z.string() })),
});
export type ProjectImportPreview = z.infer<typeof projectImportPreviewSchema>;

/** One step of the commit: a child import batch. */
export const projectImportStepSchema = z.object({
  entity: z.enum(["location_node", "boq_item", "activity"]),
  batchId: z.string().nullable(),
  created: z.number().int(),
  skipped: z.number().int(),
  errors: z.number().int(),
});

/** What the commit did, or why it stopped. */
export const projectImportResultSchema = z.object({
  steps: z.array(projectImportStepSchema),
  baseline: z.object({ id: z.string(), name: z.string(), from: z.enum(["file", "planned_dates"]) }).nullable(),
  /** The company calendar the project now uses, and whether it was added for this import. */
  calendar: z.object({ key: z.string(), name: z.string(), added: z.boolean() }).nullable(),
  /** When the commit failed: the step and the first rows that stopped it. Nothing of the commit was kept. */
  failure: z
    .object({
      entity: z.enum(["project", "location_node", "boq_item", "activity", "calendar", "baseline"]),
      message: z.string(),
      rows: z.array(z.object({ rowNumber: z.number().int(), businessKey: z.string(), messages: z.array(z.string()) })),
    })
    .nullable(),
});
export type ProjectImportResult = z.infer<typeof projectImportResultSchema>;

/**
 * Why the file is not read: the schedule converter could not be reached (`converter_unavailable`, a passing failure
 * that is retried) or the file was refused or could not be parsed (`unreadable`).
 */
export const PROJECT_IMPORT_CONVERSION_FAILURES = ["converter_unavailable", "unreadable"] as const;
export type ProjectImportConversionFailure = (typeof PROJECT_IMPORT_CONVERSION_FAILURES)[number];

/** The last conversion attempt that failed: why, the job that retries it, and the attempts made and allowed. */
export const projectImportConversionSchema = z.object({
  failure: z.enum(PROJECT_IMPORT_CONVERSION_FAILURES),
  jobId: z.string(),
  failedAttempts: z.number().int(),
  attempts: z.number().int(),
});
export type ProjectImportConversion = z.infer<typeof projectImportConversionSchema>;

/** The stored summary: the file's projects, the preview and, after a commit, its result; before conversion, its last failure. */
export const projectImportSummarySchema = z.object({
  projects: z.array(projectImportFileProjectSchema).default([]),
  preview: projectImportPreviewSchema.nullable().default(null),
  result: projectImportResultSchema.nullable().default(null),
  conversion: projectImportConversionSchema.nullable().default(null),
});
export type ProjectImportSummary = z.infer<typeof projectImportSummarySchema>;

/** `GET /project-imports/:id` and the answer of every step. */
export interface ProjectImportView {
  id: string;
  status: ProjectImportStatus;
  error: string | null;
  fileName: string;
  fileSize: number;
  /** The reader: msproject (MS Project XML, read without the converter) or converted_schedule. */
  reader: string;
  /** Whether the file is converted; until then the preview is null. */
  converted: boolean;
  /** Why the file is not read, while the converter is retried and after the last attempt; null otherwise. */
  errorKind: ProjectImportConversionFailure | null;
  /**
   * While the converter cannot be reached and another attempt is due: that attempt's number (the first is 1), the
   * number of attempts in all, and when it starts (null while it runs). Null otherwise.
   */
  retry: { attempt: number; attempts: number; at: string | null } | null;
  /** The project to create, as entered. */
  project: ProjectImportCreateInput;
  /** The projects of the file; more than one means the person picks one. */
  fileProjects: ProjectImportFileProject[];
  /** The picked project's key, or the only one's. */
  projectKey: string | null;
  /** True while a file of several projects waits for the pick. */
  needsProject: boolean;
  roles: RoleOverridesInput;
  preview: ProjectImportPreview | null;
  result: ProjectImportResult | null;
  /** The created project, once committed. */
  projectId: string | null;
  /**
   * The child import batches of the commit, in order (locations, BOQ items, activities), as the import log shows them,
   * with their rows at `GET /imports/batches/:id/rows`. Batches of modules the caller cannot view are left out.
   */
  batches: ImportBatchView[];
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
  committedAt: string | null;
  revertedAt: string | null;
  revertedBy: { id: string; name: string } | null;
  /** Whether the caller started this import: only they pick, change roles and commit. */
  mine: boolean;
}

/** `GET /project-imports`: the tenant's project imports, newest first. */
export type ProjectImportListItem = Pick<ProjectImportView, "id" | "status" | "error" | "errorKind" | "fileName" | "project" | "projectId" | "createdBy" | "createdAt" | "committedAt" | "revertedAt" | "mine">;
