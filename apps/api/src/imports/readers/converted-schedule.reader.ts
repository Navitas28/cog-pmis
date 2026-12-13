import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { ScheduleDocument } from "@pmis/shared";
import { type ImportFileReader, type ImportTable, type ImportWorkbook, RegisterImportReader } from "./reader";
import { scheduleDocumentToActivityTable, scheduleSheets } from "./schedule-activity-table";
import { ScheduleConverterClient } from "./schedule-converter.client";

/** Converted documents kept in memory, so the steps of one import (upload, mapping, dry run, commit) convert once. */
const CACHE_SIZE = 4;
/** The sheet of a file with one project, as MS Project XML has. */
const SHEET = "Tasks";

type Format = "mpp" | "xer" | "pmxml" | "mpx";

/** The start of a file as text, without a byte order mark and leading space. */
const head = (bytes: Buffer) => bytes.subarray(0, 2048).toString("utf8").replace(/^\uFEFF/, "").trimStart();
const isOle = (b: Buffer) => b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/**
 * The schedule format of a file by its first bytes: MS Project binary (an OLE compound file, which Excel's .xls also
 * is, so only by the .mpp name), Primavera P6 XER (`ERMHDR`), P6 XML (`<APIBusinessObjects`) and MPX (`MPX,`).
 */
export function scheduleFormatOf(file: { name: string; bytes: Buffer }): Format | null {
  if (isOle(file.bytes)) return /\.mp[pt]$/i.test(file.name) ? "mpp" : null;
  const h = head(file.bytes);
  if (h.startsWith("ERMHDR")) return "xer";
  if (h.startsWith("MPX,")) return "mpx";
  if (h.startsWith("<") && h.includes("<APIBusinessObjects")) return "pmxml";
  return null;
}

/** File names sent to the converter, by format: the reader is given bytes only, and the converter sniffs them anyway. */
const FILE_NAME: Record<Format, string> = { mpp: "schedule.mpp", xer: "schedule.xer", pmxml: "schedule.xml", mpx: "schedule.mpx" };

/**
 * MS Project binary (.mpp), MPX, Primavera P6 XER and P6 XML (PMXML) files, for schedule activities (ADR 0025): the
 * schedule converter turns the file into a schedule document, and the one builder (schedule-activity-table.ts) turns
 * that into the activity table, as for MS Project XML. A file with several projects (XER and PMXML often have them)
 * gives one sheet per project, named by its code and name, so the import's sheet step is where people pick the
 * project; a file with one project gives the one sheet "Tasks".
 *
 * Failures are ScheduleConversionErrors: `retryable` when the converter is not configured, down or too slow ("Schedule
 * conversion is unavailable; upload MS Project XML."), not when it refused the file (its own message).
 */
@Injectable()
@RegisterImportReader()
export class ConvertedScheduleReader implements ImportFileReader {
  readonly key = "converted_schedule";
  // P6 XML is .xml too; MS Project XML's reader lists that extension already.
  readonly extensions = [".mpp", ".xer", ".mpx"];
  readonly entities = ["activity"] as const;
  private readonly cache = new Map<string, Promise<ScheduleDocument>>();

  constructor(private readonly client: ScheduleConverterClient) {}

  accepts(file: { name: string; bytes: Buffer }) {
    return scheduleFormatOf(file) !== null;
  }

  async open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook> {
    const doc = await this.convert(bytes);
    const sheets = doc.projects.length === 1 ? [{ sheet: SHEET, projectId: doc.projects[0]!.id }] : scheduleSheets(doc);
    const tables = new Map<string, ImportTable>();
    return {
      sheets: sheets.map((s) => s.sheet),
      table: (sheet) => {
        const s = sheets.find((x) => x.sheet === sheet);
        if (!s) throw new Error(`The file has no sheet "${sheet}".`);
        if (!tables.has(sheet)) tables.set(sheet, scheduleDocumentToActivityTable(doc, s.projectId, { maxRows: opts.maxRows }));
        return tables.get(sheet)!;
      },
    };
  }

  /** The file's schedule document, converted once per file content while it stays in the cache. */
  private convert(bytes: Buffer): Promise<ScheduleDocument> {
    const key = createHash("sha256").update(bytes).digest("hex");
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const format = scheduleFormatOf({ name: ".mpp", bytes }) ?? "mpp";
    const pending = this.client.convert(bytes, FILE_NAME[format]);
    this.cache.set(key, pending);
    // A failure is not kept: the next attempt asks the converter again.
    pending.catch(() => this.cache.delete(key));
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return pending;
  }
}
