/**
 * The import engine's records as the API returns them (domain model 20.2, ADR 0021), shared by the API and the web
 * import wizard and log.
 */
import type { EntityKey, FieldType } from "./entities/definition.js";
import type { Weekday } from "./settings.js";

/**
 * Data rows above which the dry run and the commit run as background jobs (ADR 0020) and the screen follows their
 * status, instead of answering in the request. A thousand rows validate and save in a few seconds on a remote
 * database; above that a request would risk the proxy's timeout.
 */
export const IMPORT_JOB_THRESHOLD = 1000;

/** Most data rows one file may hold. */
export const IMPORT_MAX_ROWS = 20_000;

/** Largest file accepted, in bytes. */
export const IMPORT_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Where a batch is:
 * - uploaded: the file is stored and read; columns are being matched. A file that needs converting first (MPP, XER,
 *   P6 XML, MPX) is read by a background job: until it is done the batch has no sheet and `reading` is true.
 * - validating: a background dry run is running.
 * - validated: the dry run is done; the person confirms or changes the mapping.
 * - committing: a background commit is running.
 * - committed: the rows are saved.
 * - reverted: the batch was undone.
 * - failed: a background dry run failed (the error says why); the dry run can be run again. When the file itself could
 *   not be read (no sheet), it has to be uploaded again.
 */
export const IMPORT_STATUSES = ["uploaded", "validating", "validated", "committing", "committed", "reverted", "failed"] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** What a row does: create a record, update the record with its business key, change nothing, or not import (errors). */
export const IMPORT_ACTIONS = ["create", "update", "skip", "error"] as const;
export type ImportAction = (typeof IMPORT_ACTIONS)[number];

/**
 * A problem with one row, or a note about it. `field` is the field key, or "" for the whole row; `column` the 0-based
 * column, if any. An error (no level) keeps the row from being imported; a warning only tells people what the import
 * made of the row (a code read as 1.10, a total row left out, a change that goes to a variation).
 */
export interface ImportIssue {
  field: string;
  column: number | null;
  message: string;
  level?: "warning";
}

/** Whether an issue stops its row from being imported (anything but a warning). */
export const isBlocking = (issue: ImportIssue) => issue.level !== "warning";

export interface ImportBatchView {
  id: string;
  entity: EntityKey;
  projectId: string | null;
  fileName: string;
  status: ImportStatus;
  error: string | null;
  sheet: string | null;
  headerRow: number;
  mapping: Record<string, number> | null;
  totalRows: number;
  counts: Record<ImportAction, number>;
  /** Existing records the import removed (ImportReplace); they are no rows of the file. */
  removed: number;
  warnings: string[];
  /** Runs as background jobs (more than IMPORT_JOB_THRESHOLD rows). */
  background: boolean;
  /**
   * The file is still being read in the background (converted): the mapping step waits until this turns false. While
   * the job tries again, `error` says why it waits; if it gives up, the batch is "failed" with no sheet.
   */
  reading: boolean;
  createdBy: { id: string; name: string };
  createdAt: string;
  validatedAt: string | null;
  committedAt: string | null;
  revertedAt: string | null;
  revertedBy: { id: string; name: string } | null;
  /** The caller uploaded it and so may run its dry run and confirm it. */
  mine: boolean;
  /** The project import this batch is a step of (ADR 0026), or null for a file imported on its own. */
  parentImportId: string | null;
}

/** A field the file can fill, as the mapping step shows it. */
export interface ImportFieldView {
  key: string;
  header: string;
  type: FieldType;
  required: boolean;
  /** Part of the business key that matches rows to existing records. */
  businessKey: boolean;
  guidance: string;
  /** Fields shown together under this heading, only when matched or added (quantities per location). */
  group?: string;
  /** Matched automatically and not shown on the mapping step: a column a file reader writes for the import itself. */
  hidden?: true;
  /** Filled by a lookup during the import (with `hidden`): the check step shows it as text, in a column of its own. */
  lookedUp?: true;
}

/** The file read with a sheet and header row: what the mapping step needs. */
export interface ImportAnalysis {
  batch: ImportBatchView;
  reader: string;
  sheets: string[];
  sheet: string;
  headerRow: number;
  /** Header cells of the header row, by column (null for an empty header). */
  headers: (string | null)[];
  /** The first data rows under the header, as displayed text, for the mapping preview. */
  sample: (string | null)[][];
  dataRows: number;
  fields: ImportFieldView[];
  /** Field key to column: the person's saved mapping where its headers are found, then headers matched by label and alias. */
  mapping: Record<string, number>;
  /** Columns matching fields the caller's role does not see: never read (ADR 0019). */
  ignored: { column: number; header: string }[];
  /**
   * Rows each sheet holds, by sheet, when the reader knows them without the mapping: a schedule file of several
   * projects (one sheet per project) counts each project's activities for the project picker. Null otherwise.
   */
  sheetRows: Record<string, number> | null;
  /**
   * A schedule file's calendar, when it differs from the project's schedule calendar in working days or holidays (the
   * calendar the project's dates are worked out on, ADR 0014). The check step offers to use it for the project
   * (`adoptCalendar` on commit, as a project import does, ADR 0026). Null when they match or the file has none.
   */
  calendar: ImportCalendarChoice | null;
}

/** The file's calendar against the project's schedule calendar, as the check step shows them. */
export interface ImportCalendarChoice {
  /** The file's project calendar: its name in the file, working days, hours in a working day and holidays. */
  file: { name: string; workdays: Weekday[]; hoursPerDay: number; holidays: number };
  project: { name: string; workdays: Weekday[]; holidays: number };
  /** The caller may change the project's calendar (projects edit), so the check step offers it. */
  canAdopt: boolean;
}

/** What confirming a checked import may also do. */
export interface ImportCommitInput {
  /** Use the schedule file's calendar for the project (ImportAnalysis.calendar). Off unless asked. */
  adoptCalendar?: boolean;
  /** What to do with the records that are there already. Left out: rows update the records they match and add the rest. */
  replace?: ImportReplace;
  /**
   * The comparison's revision, sent when there was nothing to ask: the save is refused if records were added or
   * removed since. With `replace`, its own revision says that.
   */
  revision?: string;
}

/** One choice for all, and the ones it does not hold for. */
export interface ImportChoice<C extends string, K> {
  default: C;
  except: K[];
}

/**
 * How an import treats existing records (ADR 0047). Override removes them all and adds the file's. Rebase settles each
 * difference: records the file does not have (by id), rows that change a record and rows that are new (by row number).
 * `revision` is the comparison's (ImportComparison), so records added or removed since are compared again first.
 */
export type ImportReplace =
  | { mode: "override"; revision: string }
  | {
      mode: "rebase";
      revision: string;
      missing: ImportChoice<"keep" | "remove", string>;
      changed: ImportChoice<"file" | "saved", number>;
      added: ImportChoice<"add" | "skip", number>;
    };

/** An existing record the file does not have. */
export interface ImportMissingRecord {
  id: string;
  /** Id of the missing record it sits under, if any: that one stays while this one does. */
  parentId: string | null;
  businessKey: string;
  values: Record<string, unknown>;
  /** Why it cannot be removed (it is in a baseline, has comments), or null. */
  inUse: string | null;
}

/** A checked file against the records that are there already, for the question an import asks. */
export interface ImportComparison {
  /** Whether the import asks: there are records, and imports of the entity can remove them. */
  asks: boolean;
  revision: string;
  /** Records there are now. */
  existing: number;
  /** Records that cannot be removed, which rule out an override, with the first reasons. */
  inUse: { count: number; reasons: string[] };
  missing: ImportMissingRecord[];
}

/**
 * What an upload answers: the mapping step at once, or for a file read in the background only the batch, `reading`.
 * The screen then follows the batch until it is read and asks for the mapping step (`GET .../analysis`).
 */
export type ImportUpload = ImportAnalysis | { batch: ImportBatchView };

/** Whether an upload answered the mapping step, rather than a batch still being read. */
export const isImportAnalysis = (u: ImportUpload): u is ImportAnalysis => "sheets" in u;

/** The files an entity's import reads (from its readers), for the upload screen's file picker and words. */
export interface ImportFormatsView {
  /** ".xlsx", ".xer", ... each once. */
  extensions: string[];
  /** How people call them, each once: ["Excel"], ["Excel", "MS Project", "Primavera P6", "MPX"]. */
  names: string[];
  /** The names in a sentence: "Excel", "Excel, MS Project, Primavera P6 or MPX". */
  label: string;
}

/** One row of a batch, as the dry run planned it or the commit did it. Values the caller's role does not see are left out. */
export interface ImportRowView {
  rowNumber: number;
  action: ImportAction;
  businessKey: string;
  recordId: string | null;
  /** The row's values by field key (as written in the cells for error rows). */
  values: Record<string, unknown>;
  /** Updates: the values before the import of the fields it changes. */
  before: Record<string, unknown> | null;
  issues: ImportIssue[];
}

export interface ImportRowsPage {
  rows: ImportRowView[];
  total: number;
}

/**
 * The records that stay when a rebase keeps `kept` (ADR 0047): those, and every record above one of them, as a summary
 * stays with what is under it. The API and the web decide by this one rule.
 */
export function keptWithAbove<K>(kept: Iterable<K>, parentOf: (key: K) => K | null | undefined): Set<K> {
  const out = new Set(kept);
  for (const start of [...out]) for (let p = parentOf(start); p != null && !out.has(p); p = parentOf(p)) out.add(p);
  return out;
}
