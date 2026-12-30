/**
 * File readers of the import engine (ADR 0021). A reader turns a file into tables of cells: one per sheet, the header
 * row among the rows. Everything after (header detection, column matching, validation) is the engine's, so a new
 * format is only a reader: Excel, and MS Project XML for activities, whose one table has the names of MS Project's
 * columns (WBS, Name, Start, ...) as headers, matched to fields by the definition's aliases.
 *
 * A reader is a Nest provider marked with @RegisterImportReader(); the engine finds every marked provider at start.
 */
import { DiscoveryService } from "@nestjs/core";
import type { EntityKey, ProjectImportCalendar } from "@pmis/shared";

/** A cell: numbers stay numbers, dates are YYYY-MM-DD text, booleans stay booleans, everything else is trimmed text. */
export type ImportCell = string | number | boolean | null;

/** One sheet of a file. */
export interface ImportTable {
  rows: ImportCell[][];
  /** The text each cell displays, so a code formatted "1.10" keeps its zero. Same shape as rows. */
  texts: (string | null)[][];
  /**
   * Columns matched to fields only by a header equal to a field's label or alias, never by its start: columns named by
   * people in the source file (a schedule's activity codes and UDFs), so "Duration Type" does not become the duration.
   */
  exactColumns?: readonly number[];
  /** What to check in this table before confirming, for people (rows of a scan that may be misread). */
  warnings?: readonly string[];
}

/** A file opened by a reader. */
export interface ImportWorkbook {
  /** Sheet names, in file order (formats without sheets give one). */
  sheets: string[];
  /** A sheet's cells. Throws an Error with a message for people when the sheet cannot be read or is too large. */
  table(sheet: string): ImportTable;
  /** Rows each sheet holds, when the reader knows them without reading the sheets (a schedule's projects). */
  sheetRows?: Readonly<Record<string, number>>;
  /** The working calendar of a sheet's schedule (schedule files), or null when it has none. */
  calendar?(sheet: string): ProjectImportCalendar | null;
}

export interface ImportFileReader {
  /** Fixed key stored on the batch, for example "excel". */
  readonly key: string;
  /** File extensions it reads, for the upload screen's file picker (".xlsx"). */
  readonly extensions: readonly string[];
  /** How people call the files it reads, for the upload screen's words ("Excel"; "MS Project", "Primavera P6"). */
  readonly formatNames: readonly string[];
  /** The entities whose files it reads; every entity when left out. */
  readonly entities?: readonly EntityKey[];
  /** Never offered for uploads: only the API's own callers create its batches (derived batches). */
  readonly hidden?: boolean;
  /** Whether it reads this file, judged by its first bytes (and name only where the format has no signature). */
  accepts(file: { name: string; bytes: Buffer }): boolean;
  /**
   * Readers whose files need a slow step before they can be read, such as a call to the schedule converter: turns the
   * uploaded file into the bytes `open` reads. The engine runs it once per upload, in a background job, keeps what it
   * returns beside the file and opens that from then on; the upload answers before the file is read. Throws an Error
   * with a message for people when it cannot (a retryable ScheduleConversionError is tried again).
   */
  prepare?(file: { name: string; bytes: Buffer }): Promise<Buffer>;
  /**
   * Opens the file (what `prepare` returned, for readers that have it). Throws an Error with a message for people
   * when it cannot. `maxRows` caps the rows of a table.
   */
  open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook>;
}

/**
 * A reader's prepare step that did not give a result (a converter service). `retryable` says whether trying again can
 * help (the import job then retries on its queue's policy), with `retrying` shown while it waits and `unavailable`
 * when it gives up. Not retryable: the message says why the file was refused.
 */
export class FileConversionError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly unavailable: string = message,
    readonly retrying: string = "Reading the file is unavailable just now; trying again shortly.",
  ) {
    super(message);
  }
}

export const RegisterImportReader = DiscoveryService.createDecorator<void>();
