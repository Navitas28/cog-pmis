import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { type ImportCell, type ImportFileReader, type ImportTable, type ImportWorkbook, RegisterImportReader } from "./reader";

/** Marks a table file, so no other JSON reads as one. */
const FORMAT = "pmis-import-tables";

/**
 * A named table of a derived batch: rows of cells, the header row among them (usually the first). Cells as the
 * engine reads them: numbers, booleans, dates as YYYY-MM-DD text, other text, or null for a blank.
 */
export interface DerivedTable {
  name: string;
  rows: ImportCell[][];
  /** Shown on the check step (ImportTable.warnings). */
  warnings?: string[];
}

const cell = z.union([z.string(), z.number().finite(), z.boolean(), z.null()]);
const tableFile = z.object({
  format: z.literal(FORMAT),
  version: z.literal(1),
  tables: z
    .array(z.object({ name: z.string().min(1).max(200), rows: z.array(z.array(cell)), warnings: z.array(z.string()).optional() }))
    .min(1)
    .refine((ts) => new Set(ts.map((t) => t.name)).size === ts.length, "Table names must be different."),
});

const NOT_TABLES = "This file is not a table file of the import engine.";

/** The stored form of tables: `{ format: "pmis-import-tables", version: 1, tables: [{ name, rows }] }` as JSON. */
export function tableJsonBytes(tables: readonly DerivedTable[]): Buffer {
  return Buffer.from(JSON.stringify({ format: FORMAT, version: 1, tables }), "utf8");
}

/**
 * Tables the API builds itself (domain model 20.2): a project import turns a converted schedule into tables of
 * locations, BOQ items and activities and runs each through the engine as a derived batch
 * (ImportsService.createDerivedBatch). Hidden: never offered for uploads, so people cannot upload this format.
 */
@Injectable()
@RegisterImportReader()
export class TableJsonReader implements ImportFileReader {
  readonly key = "table_json";
  readonly extensions = [".json"];
  readonly formatNames = ["JSON tables"];
  readonly hidden = true;

  accepts({ bytes }: { name: string; bytes: Buffer }) {
    return parse(bytes) !== null;
  }

  async open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook> {
    const file = parse(bytes);
    if (!file) throw new Error(NOT_TABLES);
    const tables = new Map<string, ImportTable>();
    for (const t of file.tables) {
      if (t.rows.length > opts.maxRows) throw new Error(`Table "${t.name}" has more than ${opts.maxRows.toLocaleString("en-IN")} rows.`);
      const rows = t.rows.map((r) => r.map(normal));
      tables.set(t.name, { rows, texts: rows.map((r) => r.map((c) => (c === null ? null : String(c)))), warnings: t.warnings });
    }
    return {
      sheets: file.tables.map((t) => t.name),
      table: (sheet) => {
        const t = tables.get(sheet);
        if (!t) throw new Error(`The file has no table "${sheet}".`);
        return t;
      },
    };
  }
}

function parse(bytes: Buffer): z.infer<typeof tableFile> | null {
  try {
    const res = tableFile.safeParse(JSON.parse(bytes.toString("utf8")));
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

/** Text trimmed, blank text as null, as the Excel reader gives cells. */
const normal = (c: ImportCell): ImportCell => (typeof c === "string" ? c.trim() || null : c);
