import { Injectable } from "@nestjs/common";
import * as XLSX from "xlsx";
import { type ImportCell, type ImportFileReader, type ImportTable, type ImportWorkbook, RegisterImportReader } from "./reader";

/** Columns read from a sheet; anything further right is ignored. */
const MAX_COLS = 100;
/** Rows above the header the engine looks through (title rows, a logo). */
const HEADER_ALLOWANCE = 50;

const isZip = (b: Buffer) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isOle = (b: Buffer) => b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

const UNREADABLE = "This file could not be read as an Excel workbook (.xlsx or .xls).";

/** Excel workbooks (.xlsx and .xls), through SheetJS. */
@Injectable()
@RegisterImportReader()
export class ExcelReader implements ImportFileReader {
  readonly key = "excel";
  readonly extensions = [".xlsx", ".xls"];
  readonly formatNames = ["Excel"];

  // A real workbook only: .xlsx is a zip, .xls an OLE compound file. Without this any text file reads as one column.
  // MS Project's .mpp is an OLE compound file too, read by the converted schedule reader.
  accepts({ name, bytes }: { name: string; bytes: Buffer }) {
    return isZip(bytes) || (isOle(bytes) && !/\.mp[pt]$/i.test(name));
  }

  async open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook> {
    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(bytes, { type: "buffer", cellDates: true, cellNF: false, cellHTML: false, dense: false });
    } catch {
      throw new Error(UNREADABLE);
    }
    if (!wb.SheetNames.length) throw new Error("The workbook has no sheets.");
    return {
      sheets: [...wb.SheetNames],
      table: (sheet) => {
        const ws = wb.Sheets[sheet];
        if (!ws) throw new Error(`The workbook has no sheet "${sheet}".`);
        return sheetTable(ws, opts.maxRows + HEADER_ALLOWANCE, sheet);
      },
    };
  }
}

function sheetTable(ws: XLSX.WorkSheet, maxRows: number, name: string): ImportTable {
  if (!ws["!ref"]) return { rows: [], texts: [] };
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const lastCol = Math.min(range.e.c, MAX_COLS - 1);
  const rows: ImportCell[][] = [];
  const texts: (string | null)[][] = [];
  let lastNonEmpty = -1;
  for (let r = 0; r <= range.e.r; r++) {
    const row: ImportCell[] = [];
    const text: (string | null)[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      const v = cellValue(cell);
      row.push(v);
      text.push(cell?.w !== undefined ? String(cell.w).trim() || null : v === null ? null : String(v));
    }
    if (row.some((c) => c !== null)) {
      if (r >= maxRows) throw new Error(`Sheet "${name}" has more than ${(maxRows - HEADER_ALLOWANCE).toLocaleString("en-IN")} rows. Split the file and import the parts one after another.`);
      lastNonEmpty = r;
    }
    rows.push(row);
    texts.push(text);
  }
  return { rows: rows.slice(0, lastNonEmpty + 1), texts: texts.slice(0, lastNonEmpty + 1) };
}

function cellValue(cell: XLSX.CellObject | undefined): ImportCell {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  if (cell.t === "n") return Number.isFinite(cell.v as number) ? (cell.v as number) : null;
  if (cell.t === "b") return Boolean(cell.v);
  if (cell.t === "d" && cell.v instanceof Date) return dateText(cell.v);
  if (cell.t === "e") return null;
  const s = String(cell.v).trim();
  return s || null;
}

/** A date cell as YYYY-MM-DD. SheetJS gives the local midnight of the cell's day; round to the nearest day so time zones do not shift it. */
function dateText(d: Date): string {
  const t = new Date(Math.round((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000) * 86_400_000);
  return t.toISOString().slice(0, 10);
}
