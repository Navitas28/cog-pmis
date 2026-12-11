/**
 * BOQ Excel parsing: sheet choice, header detection, column suggestion, row interpretation and validation.
 * Pure functions (no database), so they are unit tested directly.
 *
 * Patterns handled, all seen in real contractor files:
 * - .xls (Excel 97-2003) and .xlsx; the BOQ sheet is picked automatically from several sheets
 * - title rows above the header, merged cells, notes rows, multi-row descriptions
 * - codes split over two columns ("EXV-" + "1"), sections like "EXV-000", letter sub-items in their own column ("a)")
 * - dotted codes (1 > 1.1 > 1.1.a), lettered sections (A > A1), "1.10" stored by Excel as the number 1.1
 * - "R/o" (rate only) instead of a quantity
 * - quantity columns per location (Podium, Tower A ... Tower E) next to the total quantity
 * - subtotal, total and tax rows
 */
import * as XLSX from "xlsx";

export const BOQ_FIELDS = ["code", "name", "unit", "quantity", "rate", "amount", "category", "budgetRate"] as const;
export type BoqField = (typeof BOQ_FIELDS)[number];
export type ColumnMapping = Partial<Record<BoqField, number>>;

export const REQUIRED_FIELDS: BoqField[] = ["code", "name"];

/** Synonyms in priority order: earlier entries win when several columns match (Tender item no. beats Sl no.). */
const SYNONYMS: Record<BoqField, string[]> = {
  code: ["tender item no", "tender item no.", "boq item no", "item code", "item no", "item no.", "item number", "boq ref", "code", "ref", "s no", "s.no", "s. no", "sl no", "sl. no", "sl.no", "sl. no.", "sr no", "sr. no", "sl #", "sl#", "no", "no.", "item"],
  name: ["item description", "description of item", "description of work", "description of works", "description", "particulars", "work description", "item name", "item of work", "name"],
  unit: ["unit", "units", "uom", "unit of measurement"],
  quantity: ["total qty", "total quantity", "boq qty", "boq quantity", "qty", "qty.", "quantity", "quantities"],
  rate: ["rate", "unit rate", "rate (rs)", "rate in rs", "rate (inr)", "rate rs", "rate rs."],
  amount: ["amount", "amount (rs)", "amount in rs", "total amount", "amount (inr)", "total"],
  category: ["category", "trade", "work type"],
  budgetRate: ["budget rate", "cost rate", "internal rate"],
};

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[:*]/g, "").trim();

export type Cell = string | number | null;

export interface SheetData {
  sheets: string[];
  sheet: string;
  /** Cell values: numbers stay numbers, everything else is trimmed text. */
  rows: Cell[][];
  /** Displayed text of each cell, used for codes so "1.10" formatted text is kept when available. */
  texts: (string | null)[][];
}

const MAX_ROWS = 10_000;
const MAX_COLS = 60;

/** Reads a workbook (.xls or .xlsx). Without a sheet name, picks the sheet that looks most like a BOQ. */
export async function readWorkbook(buffer: Buffer, sheetName?: string): Promise<SheetData> {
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
    return { sheets: wb.SheetNames, sheet: sheetName, ...read(sheetName) };
  }
  let best: { name: string; data: ReturnType<typeof read>; score: number } | null = null;
  for (const name of wb.SheetNames) {
    const data = read(name);
    if (!data.rows.length) continue;
    const h = detectHeader(data.rows);
    // Score: matched header fields, then number of data rows as tie breaker.
    const score = (h ? Object.keys(h.mapping).length * 100_000 : 0) + data.rows.length;
    if (!best || score > best.score) best = { name, data, score };
  }
  if (!best) throw new Error("The workbook has no data");
  return { sheets: wb.SheetNames, sheet: best.name, ...best.data };
}

function sheetToRows(ws: XLSX.WorkSheet): { rows: Cell[][]; texts: (string | null)[][] } {
  if (!ws["!ref"]) return { rows: [], texts: [] };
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
  return { rows: rows.slice(0, lastNonEmpty + 1), texts: texts.slice(0, lastNonEmpty + 1) };
}

function cellValue(cell: XLSX.CellObject | undefined): Cell {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  if (cell.t === "n") return Number.isFinite(cell.v as number) ? (cell.v as number) : null;
  if (cell.t === "d" && cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  if (cell.t === "e") return null;
  const s = String(cell.v).trim();
  return s || null;
}

/** Finds the header row: the row within the first 40 that matches the most known column names. */
export function detectHeader(rows: Cell[][]): { headerRow: number; mapping: ColumnMapping } | null {
  let best: { headerRow: number; mapping: ColumnMapping; score: number } | null = null;
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const mapping = suggestMapping(rows[r]!);
    const score = Object.keys(mapping).length;
    if (score >= 2 && mapping.name !== undefined && (!best || score > best.score)) best = { headerRow: r, mapping, score };
  }
  return best ? { headerRow: best.headerRow, mapping: best.mapping } : null;
}

export function suggestMapping(header: Cell[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  const headers = header.map((h) => (h === null ? null : norm(String(h))));
  // For each field, try synonyms in priority order; exact matches before "starts with" matches.
  for (const pass of ["exact", "prefix"] as const) {
    for (const field of BOQ_FIELDS) {
      if (mapping[field] !== undefined) continue;
      outer: for (const syn of SYNONYMS[field]) {
        for (let c = 0; c < headers.length; c++) {
          const h = headers[c];
          if (h === null || h === undefined || used.has(c)) continue;
          const hit = pass === "exact" ? h === syn : h.startsWith(`${syn} `) || h.startsWith(`${syn}(`) || h.startsWith(`${syn}.`);
          if (hit) {
            mapping[field] = c;
            used.add(c);
            break outer;
          }
        }
      }
    }
  }
  return mapping;
}

/**
 * Columns that hold quantity per location: headed, unmapped, between the unit column and the total quantity
 * column (or after the unit when there is no total), and numeric in at least some data rows.
 */
export function suggestLocationColumns(rows: Cell[][], headerRow: number, mapping: ColumnMapping): { index: number; header: string }[] {
  // Only a real BOQ (unit and quantity columns present) has per-location quantity columns.
  if (mapping.unit === undefined || mapping.quantity === undefined) return [];
  const header = rows[headerRow] ?? [];
  const mapped = new Set(Object.values(mapping));
  const start = (mapping.unit ?? mapping.name ?? 0) + 1;
  const end = mapping.quantity ?? mapping.rate ?? header.length;
  const out: { index: number; header: string }[] = [];
  for (let c = start; c < end; c++) {
    if (mapped.has(c) || header[c] === null || header[c] === undefined) continue;
    const numeric = rows.slice(headerRow + 1, headerRow + 400).filter((r) => typeof r[c] === "number").length;
    if (numeric >= 1) out.push({ index: c, header: String(header[c]).trim() });
  }
  return out;
}

const UNIT_ALIASES: Record<string, string> = {
  cum: "m3", "cu.m": "m3", "cu m": "m3", cumt: "m3", m3: "m3", "m³": "m3", cbm: "m3", "cu.m.": "m3",
  sqm: "m2", "sq.m": "m2", "sq m": "m2", "sq.mt": "m2", m2: "m2", "m²": "m2", sqmt: "m2", "sq.m.": "m2",
  rmt: "m", rm: "m", "r.m": "m", rmtr: "m", m: "m", mtr: "m", metre: "m", meter: "m", lm: "m", rmt_: "m",
  mt: "MT", "m.t.": "MT", tonne: "MT", tonnes: "MT", ton: "MT", t: "MT", "m.t": "MT",
  kg: "kg", kgs: "kg",
  no: "No", nos: "No", "no.": "No", "nos.": "No", each: "No", ea: "No", number: "No",
  ls: "LS", "l.s": "LS", "l.s.": "LS", "lump sum": "LS", lumpsum: "LS",
  sqft: "sqft", "sq.ft": "sqft", sft: "sqft", "sq ft": "sqft", cft: "cft", rft: "rft",
  ltr: "L", litre: "L", l: "L",
  km: "km", ha: "ha", bag: "bag", bags: "bag",
};

export function normalizeUnit(u: Cell): string | null {
  if (u === null) return null;
  const k = String(u).toLowerCase().replace(/\s+/g, " ").trim();
  return UNIT_ALIASES[k] ?? UNIT_ALIASES[k.replace(/\.$/, "")] ?? String(u).trim();
}

/** "R/o", "RO", "Rate only": the item is priced but has no quantity yet. */
const RATE_ONLY = /^(r\s*\/\s*o|r\.?o\.?|rate\s*only)$/i;

export function parseNumber(v: Cell): number | null {
  if (v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = v.replace(/[,₹\s]/g, "").replace(/^rs\.?/i, "");
  if (t === "" || t === "-" || t === "--") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

const LETTER_CODE = /^\(?([a-z]|[ivx]{1,4})\)?\.?$|^\(([A-Z])\)$/;
/** Trade-prefixed codes: EXV-1, CON.007, WTP 12. Group 1 is the prefix, group 2 the number. */
const ALNUM_CODE = /^([A-Za-z]+)[-.\s/]?(\d+)$/;
/** Section codes: EXV-000, CON-0, FW-ooo (letter o typed for zero). */
const SECTION_CODE = /^([A-Za-z]+)[-.\s/]?([0oO]+)$/;
const SUMMARY_ROW = /^(sub[\s-]?total|total|grand total|net total|service tax|vat\b|gst\b|tax\b|cess\b|carried (over|forward)|brought forward|c\/f|b\/f|less\b|add\b)/i;
/** Bullet markers used in the code column for description lines: "-", "•", "*". */
const BULLET = /^[-–—•*·]+$/;
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const NOTE_ROW = /^(notes?\b|n\.?b\.?\b|general notes|specifications?\b)/i;

function joinCode(parts: (string | null)[]): string | null {
  const p = parts.map((x) => (x === null ? "" : x.replace(/\s+/g, ""))).filter(Boolean);
  if (!p.length) return null;
  let out = p[0]!;
  for (const next of p.slice(1)) out = /[-/.]$/.test(out) ? `${out}${next}` : LETTER_CODE.test(next) ? `${out}.${LETTER_CODE.exec(next)![1] ?? LETTER_CODE.exec(next)![2]}` : `${out}.${next}`;
  return out.replace(/\.$/, "");
}

export type IssueLevel = "error" | "warning";
export interface ParsedItem {
  rowNumber: number;
  code: string;
  parentCode: string | null;
  name: string;
  description: string | null;
  unit: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number | null;
  category: string | null;
  budgetRate: number | null;
  rateOnly: boolean;
  /** Quantity per location column index, when the file has location quantity columns. */
  locationQuantities: Record<number, number>;
  isLeaf: boolean;
  issues: { level: IssueLevel; message: string }[];
}

export interface ParseResult {
  items: ParsedItem[];
  skippedRows: { rowNumber: number; reason: string }[];
  errorCount: number;
  warningCount: number;
  totalAmount: number;
}

export interface InterpretOptions {
  /** Displayed cell text, to read codes as shown in Excel. */
  texts?: (string | null)[][];
  /** Column indexes holding quantity per location. */
  locationColumns?: number[];
}

export function interpretRows(rows: Cell[][], headerRow: number, mapping: ColumnMapping, opts: InterpretOptions = {}): ParseResult {
  const missing = REQUIRED_FIELDS.filter((f) => mapping[f] === undefined);
  if (missing.length) throw new Error(`Map these columns first: ${missing.join(", ")}`);
  const get = (row: Cell[], f: BoqField) => (mapping[f] === undefined ? null : row[mapping[f]!] ?? null);
  const header = rows[headerRow] ?? [];
  const locationColumns = opts.locationColumns ?? [];

  // The code may continue into following columns with no header of their own (for example "EXV-" | "1" | "a)").
  const mapped = new Set<number>([...Object.values(mapping), ...locationColumns]);
  const codeCols = [mapping.code!];
  for (let c = mapping.code! + 1; c < header.length && (header[c] === null || header[c] === undefined) && !mapped.has(c); c++) codeCols.push(c);
  const codeAt = (r: number) => joinCode(codeCols.map((c) => opts.texts?.[r]?.[c] ?? (rows[r]![c] === null ? null : String(rows[r]![c]))));

  const items: ParsedItem[] = [];
  const skippedRows: ParseResult["skippedRows"] = [];
  let lastMainCode: string | null = null;
  let lastMain: ParsedItem | null = null;
  let last: ParsedItem | null = null;
  /** Sub-items created so far under each main item, for numbering unlabelled sub-item rows. */
  const childCount = new Map<string, number>();
  const seen = new Set<string>();
  const lastChildOf = new Map<string, string>();

  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r]!;
    const rowNumber = r + 1;
    if (row.every((c) => c === null)) continue;
    let rawCode = codeAt(r);
    if (rawCode && BULLET.test(rawCode)) rawCode = null;
    const nameCell = get(row, "name");
    const name = nameCell === null ? null : String(nameCell).replace(/\s+/g, " ").trim();
    const qtyRaw = get(row, "quantity");
    const rateRaw = get(row, "rate");
    const amountRaw = get(row, "amount");
    const hasLocationQty = locationColumns.some((c) => typeof row[c] === "number");

    if (!rawCode && (!name || SUMMARY_ROW.test(name))) {
      skippedRows.push({ rowNumber, reason: name ? "Total or tax row" : "No code or description" });
      continue;
    }
    if (!rawCode && qtyRaw === null && rateRaw === null && !hasLocationQty) {
      if (!last || (name && (NOTE_ROW.test(name) || name.length > 400))) {
        skippedRows.push({ rowNumber, reason: "Note" });
        continue;
      }
      if (amountRaw !== null) {
        skippedRows.push({ rowNumber, reason: "Total or tax row" });
        continue;
      }
      last.description = last.description ? `${last.description} ${name}` : name;
      continue;
    }

    const issues: ParsedItem["issues"] = [];
    if (!rawCode) {
      // A priced line with no code. Under a heading-like item (no quantity or rate of its own) or after its
      // sub-items, it is an unlabelled sub-item: number it. Otherwise skip it and say so.
      const underHeading = lastMain && lastMainCode && (last === lastMain ? lastMain.quantity === null && lastMain.rate === null && !lastMain.rateOnly : last?.code.startsWith(`${lastMainCode}.`));
      if (underHeading) {
        const n = (childCount.get(lastMainCode!) ?? 0) + 1;
        rawCode = `${lastMainCode}.${LETTERS[n - 1] ?? n}`;
        issues.push({ level: "warning", message: `No code in the file; numbered as ${rawCode}` });
      } else {
        skippedRows.push({ rowNumber, reason: rateRaw !== null || amountRaw !== null ? "Priced row without a code (check in Excel)" : "Quantity-only row without a code" });
        continue;
      }
    }
    if (rawCode && LETTER_CODE.test(rawCode)) {
      const m = LETTER_CODE.exec(rawCode)!;
      const letter = (m[1] ?? m[2]!).toLowerCase();
      if (lastMainCode) rawCode = `${lastMainCode}.${letter}`;
      else issues.push({ level: "error", message: `Sub-item "${rawCode}" has no item above it` });
    }
    let code: string = rawCode;
    // A sub-item letter repeated under the same item (two "c)") is a typing slip; keep both as c and c2.
    if (seen.has(code) && lastMainCode && code.startsWith(`${lastMainCode}.`) && LETTER_CODE.test(code.slice(lastMainCode.length + 1))) {
      let k = 2;
      while (seen.has(`${code}${k}`)) k++;
      issues.push({ level: "warning", message: `Sub-item letter repeated in the file; saved as ${code}${k}` });
      code = `${code}${k}`;
    }
    // Excel stores "1.10" as the number 1.1. If 1.1 is already used and the previous sibling was 1.9, read it as 1.10.
    if (seen.has(code) && /^\d+(\.\d+)+$/.test(code)) {
      const parent = code.slice(0, code.lastIndexOf("."));
      const prevSibling = lastChildOf.get(parent);
      const candidate: string = `${code}0`;
      const prevLast = prevSibling ? Number(prevSibling.split(".").pop()) : NaN;
      if (Number(candidate.split(".").pop()) === prevLast + 1 && !seen.has(candidate)) {
        issues.push({ level: "warning", message: `Code read as ${candidate} (Excel showed ${code})` });
        code = candidate;
      }
    }
    // A sub-item is a lettered child of the current main item (1.1.a, EXV-1.b2); dotted numbers (1.1) are main items.
    const isSub = !!lastMainCode && code.startsWith(`${lastMainCode}.`) && /^([a-z]|[ivx]{1,4})\d*$/.test(code.slice(lastMainCode.length + 1));
    if (!isSub && !LETTER_CODE.test(code.split(".").pop() ?? "")) lastMainCode = code;
    if (isSub) childCount.set(lastMainCode!, (childCount.get(lastMainCode!) ?? 0) + 1);
    if (code.includes(".")) lastChildOf.set(code.slice(0, code.lastIndexOf(".")), code);

    const rateOnly = typeof qtyRaw === "string" && RATE_ONLY.test(qtyRaw.trim());
    const quantity = rateOnly ? null : parseNumber(qtyRaw);
    const rate = parseNumber(rateRaw);
    const amount = parseNumber(amountRaw);
    const budgetRate = parseNumber(get(row, "budgetRate"));
    for (const [label, v] of [
      ["Quantity", quantity],
      ["Rate", rate],
      ["Amount", amount],
      ["Budget rate", budgetRate],
    ] as const) {
      if (Number.isNaN(v)) issues.push({ level: "error", message: `${label} is not a number` });
      else if (v !== null && v < 0) issues.push({ level: "error", message: `${label} cannot be negative` });
    }
    const locationQuantities: Record<number, number> = {};
    for (const c of locationColumns) {
      const v = parseNumber(row[c] ?? null);
      if (v !== null && !Number.isNaN(v) && v > 0) locationQuantities[c] = v;
    }

    const item: ParsedItem = {
      rowNumber,
      code,
      parentCode: null,
      name: name || code,
      description: null,
      unit: normalizeUnit(get(row, "unit")),
      quantity: Number.isNaN(quantity) ? null : quantity,
      rate: Number.isNaN(rate) ? null : rate,
      amount: Number.isNaN(amount) ? null : amount,
      category: get(row, "category") === null ? null : String(get(row, "category")).trim(),
      budgetRate: Number.isNaN(budgetRate) ? null : budgetRate,
      rateOnly,
      locationQuantities,
      isLeaf: true,
      issues,
    };
    if (!name) issues.push({ level: "warning", message: "Description is empty; the code is used as the name" });
    items.push(item);
    seen.add(code);
    last = item;
    if (code === lastMainCode) lastMain = item;
  }

  // Hierarchy: dotted codes, lettered sections (A > A1), and "-000" sections (EXV-000 > EXV-1).
  const byCode = new Map<string, ParsedItem>();
  for (const it of items) {
    if (byCode.has(it.code)) it.issues.push({ level: "error", message: `Code ${it.code} appears more than once (first on row ${byCode.get(it.code)!.rowNumber})` });
    else byCode.set(it.code, it);
  }
  const sections = new Map<string, string>();
  for (const it of items) {
    const m = SECTION_CODE.exec(it.code);
    if (m && !sections.has(m[1]!.toUpperCase())) sections.set(m[1]!.toUpperCase(), it.code);
  }
  for (const it of items) if (/^[A-Za-z]+$/.test(it.code) && !sections.has(it.code.toUpperCase())) sections.set(it.code.toUpperCase(), it.code);
  const sectionFor = (prefix: string) => sections.get(prefix.toUpperCase());
  for (const it of items) {
    // Trade-prefixed main codes (CON.007) are whole codes, not "CON" with a dotted child.
    const tradeCode = ALNUM_CODE.exec(it.code);
    if (tradeCode && !SECTION_CODE.test(it.code)) {
      const section = sectionFor(tradeCode[1]!);
      if (section && section !== it.code) it.parentCode = section;
      continue;
    }
    const parts = it.code.split(".");
    let found = false;
    for (let n = parts.length - 1; n >= 1; n--) {
      const candidate = parts.slice(0, n).join(".");
      if (byCode.has(candidate)) {
        it.parentCode = candidate;
        found = true;
        if (n < parts.length - 1) it.issues.push({ level: "warning", message: `Parent ${parts.slice(0, parts.length - 1).join(".")} not found; placed under ${candidate}` });
        break;
      }
    }
    if (found) continue;
    const alnum = ALNUM_CODE.exec(parts[0]!);
    if (alnum && !SECTION_CODE.test(parts[0]!)) {
      const section = sectionFor(alnum[1]!);
      if (section && section !== it.code) it.parentCode = section;
    }
  }

  const parents = new Set(items.map((i) => i.parentCode).filter(Boolean));
  let totalAmount = 0;
  for (const it of items) {
    it.isLeaf = !parents.has(it.code);
    const locSum = Object.values(it.locationQuantities).reduce((a, b) => a + b, 0);
    if (it.isLeaf) {
      if (it.quantity === null && locSum > 0) it.quantity = locSum;
      // Rate given, quantity blank and no amount: priced but not yet quantified, same as "R/o".
      if (!it.rateOnly && it.quantity === null && it.rate !== null && !it.amount) it.rateOnly = true;
      if (it.rateOnly) {
        it.issues.push({ level: "warning", message: "Rate-only item: no quantity yet" });
      } else if (it.quantity === null && it.rate === null) {
        it.issues.push({ level: "warning", message: "Heading with no sub-items and no quantity" });
      } else {
        if (it.quantity === null) it.issues.push({ level: "error", message: "Quantity is missing" });
        if (it.rate === null) it.issues.push({ level: "warning", message: "Rate is missing" });
      }
      if (!it.unit && (it.quantity !== null || it.rateOnly)) it.issues.push({ level: "warning", message: "Unit is missing" });
      if (locSum > 0 && it.quantity !== null && Math.abs(locSum - it.quantity) > Math.max(0.01, it.quantity * 0.001)) {
        it.issues.push({ level: "warning", message: `Location quantities add up to ${round(locSum)}, total quantity says ${round(it.quantity)}` });
      }
      if (it.quantity !== null && it.rate !== null) {
        const calc = it.quantity * it.rate;
        totalAmount += calc;
        if (it.amount !== null && Math.abs(calc - it.amount) > Math.max(1, Math.abs(it.amount) * 0.01)) {
          it.issues.push({ level: "warning", message: `Amount ${it.amount.toLocaleString("en-IN")} differs from quantity x rate (${calc.toLocaleString("en-IN", { maximumFractionDigits: 2 })})` });
        }
      }
    } else {
      if (it.quantity !== null || it.rate !== null) {
        it.issues.push({ level: "warning", message: "Has sub-items, so its own quantity and rate are ignored; it shows the total of its sub-items" });
      }
      it.quantity = null;
      it.rate = null;
      it.locationQuantities = {};
    }
  }

  return {
    items,
    skippedRows,
    errorCount: items.reduce((a, i) => a + i.issues.filter((x) => x.level === "error").length, 0),
    warningCount: items.reduce((a, i) => a + i.issues.filter((x) => x.level === "warning").length, 0),
    totalAmount,
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
