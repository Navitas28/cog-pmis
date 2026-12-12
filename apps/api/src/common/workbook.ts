/**
 * Generic Excel workbook reading shared by every import: sheet choice, cell values and displayed texts.
 * Pure functions (no database).
 */
import * as XLSX from "xlsx";

export type Cell = string | number | null;

export interface SheetData {
  sheets: string[];
  sheet: string;
  /** Cell values: numbers stay numbers, everything else is trimmed text. */
  rows: Cell[][];
  /** Displayed text of each cell, used for codes so "1.10" formatted text is kept when available. */
  texts: (string | null)[][];
}

/**
 * Sheet rows read, title and header rows included: room for a 10,000-item BOQ (backlog F2) with its headings. A sheet
 * with data past it is refused, never cut short.
 */
export const MAX_ROWS = 20_000;
const MAX_COLS = 60;

/**
 * Reads a workbook (.xls or .xlsx). Without a sheet name, picks the sheet with the highest score,
 * so each import (BOQ, schedule) decides which sheet looks most like its own data.
 */
export async function readWorkbook(buffer: Buffer, sheetName: string | undefined, score: (rows: Cell[][]) => number): Promise<SheetData> {
  // Accept only real workbooks: .xlsx is a zip ("PK\x03\x04"), .xls is an OLE compound file (D0 CF 11 E0).
  // Without this check, any text file would be read as a one-column sheet.
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  const isOle = buffer.length > 8 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  if (!isZip && !isOle) throw new Error("This file could not be read as an Excel workbook (.xls or .xlsx).");
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer", cellDates: true, cellNF: false, cellHTML: false });
  } catch {
    throw new Error("This file could not be read as an Excel workbook (.xls or .xlsx).");
  }
  if (!wb.SheetNames.length) throw new Error("The workbook has no sheets");
  const read = (name: string) => sheetToRows(wb.Sheets[name]!);
  if (sheetName) {
    if (!wb.Sheets[sheetName]) throw new Error(`Sheet "${sheetName}" not found`);
    const { tooLong, ...data } = read(sheetName);
    if (tooLong) throw tooLongError(sheetName);
    return { sheets: wb.SheetNames, sheet: sheetName, ...data };
  }
  let best: { name: string; data: ReturnType<typeof read>; score: number } | null = null;
  for (const name of wb.SheetNames) {
    const data = read(name);
    if (!data.rows.length) continue;
    const s = score(data.rows);
    if (!best || s > best.score) best = { name, data, score: s };
  }
  if (!best) throw new Error("The workbook has no data");
  const { tooLong, ...data } = best.data;
  if (tooLong) throw tooLongError(best.name);
  return { sheets: wb.SheetNames, sheet: best.name, ...data };
}

const tooLongError = (sheet: string) =>
  new Error(`Sheet "${sheet}" has more than ${MAX_ROWS.toLocaleString("en-IN")} rows. Split it into files of at most ${MAX_ROWS.toLocaleString("en-IN")} rows and import them one after the other.`);

/** The sheet's rows up to MAX_ROWS; `tooLong` when a cell past that holds data. */
function sheetToRows(ws: XLSX.WorkSheet): { rows: Cell[][]; texts: (string | null)[][]; tooLong: boolean } {
  if (!ws["!ref"]) return { rows: [], texts: [], tooLong: false };
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const lastRow = Math.min(range.e.r, range.s.r + MAX_ROWS - 1);
  const lastCol = Math.min(range.e.c, MAX_COLS - 1);
  const rows: Cell[][] = [];
  const texts: (string | null)[][] = [];
  let lastNonEmpty = -1;
  for (let r = 0; r <= lastRow; r++) {
    const row: Cell[] = [];
    const text: (string | null)[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      const v = cellValue(cell);
      row.push(v);
      text.push(cell?.w !== undefined ? String(cell.w).trim() || null : v === null ? null : String(v));
    }
    rows.push(row);
    texts.push(text);
    if (row.some((c) => c !== null)) lastNonEmpty = r;
  }
  // Past the cap only cells that exist are looked at: formatted empty rows can stretch the range a long way.
  const tooLong =
    range.e.r > lastRow &&
    Object.keys(ws).some((addr) => !addr.startsWith("!") && XLSX.utils.decode_cell(addr).r > lastRow && cellValue(ws[addr] as XLSX.CellObject) !== null);
  return { rows: rows.slice(0, lastNonEmpty + 1), texts: texts.slice(0, lastNonEmpty + 1), tooLong };
}

function cellValue(cell: XLSX.CellObject | undefined): Cell {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  if (cell.t === "n") return Number.isFinite(cell.v as number) ? (cell.v as number) : null;
  if (cell.t === "d" && cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  if (cell.t === "e") return null;
  const s = String(cell.v).trim();
  return s || null;
}
