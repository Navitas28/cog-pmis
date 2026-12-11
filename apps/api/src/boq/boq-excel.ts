/**
 * BOQ Excel parsing: header detection, column suggestion, row interpretation and validation.
 * Pure functions (no database), so they are unit tested directly.
 * Real BOQs are messy: title rows above the header, merged cells, multi-row descriptions,
 * sub-items coded as letters (a, b, c), subtotal rows and unit spellings like "Cum" or "Sqm".
 */
import ExcelJS from "exceljs";

export const BOQ_FIELDS = ["code", "name", "unit", "quantity", "rate", "amount", "category", "budgetRate"] as const;
export type BoqField = (typeof BOQ_FIELDS)[number];
export type ColumnMapping = Partial<Record<BoqField, number>>;

export const REQUIRED_FIELDS: BoqField[] = ["code", "name"];

const SYNONYMS: Record<BoqField, string[]> = {
  code: ["item no", "item no.", "item number", "item code", "code", "s no", "s.no", "s. no", "sl no", "sl. no", "sr no", "sr. no", "no", "no.", "item", "boq ref", "ref"],
  name: ["description", "item description", "description of item", "description of work", "description of works", "particulars", "name", "item name", "work description"],
  unit: ["unit", "units", "uom", "unit of measurement"],
  quantity: ["qty", "qty.", "quantity", "quantities", "boq qty", "boq quantity"],
  rate: ["rate", "unit rate", "rate (rs)", "rate in rs", "rate (inr)", "rate rs"],
  amount: ["amount", "total", "amount (rs)", "amount in rs", "total amount", "amount (inr)"],
  category: ["category", "trade", "type", "work type"],
  budgetRate: ["budget rate", "cost rate", "internal rate"],
};

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[:*]/g, "").trim();

export type Cell = string | number | null;

/** Reads up to 5,000 rows x 40 columns of one sheet as plain values. Formulas give their cached result. */
export async function readWorkbook(buffer: Buffer, sheetName?: string): Promise<{ sheets: string[]; sheet: string; rows: Cell[][] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new Error("This file could not be read as an Excel workbook (.xlsx). Save it as .xlsx and try again.");
  }
  const sheets = wb.worksheets.map((w) => w.name);
  const ws = (sheetName && wb.getWorksheet(sheetName)) || wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) throw new Error("The workbook has no data");
  const rows: Cell[][] = [];
  const maxRow = Math.min(ws.rowCount, 5000);
  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r);
    const out: Cell[] = [];
    for (let c = 1; c <= Math.min(Math.max(ws.columnCount, 1), 40); c++) out.push(cellValue(row.getCell(c).value));
    rows.push(out);
  }
  return { sheets, sheet: ws.name, rows };
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v) return cellValue((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ("richText" in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("").trim() || null;
    if ("text" in v) return String((v as ExcelJS.CellHyperlinkValue).text).trim() || null;
  }
  return null;
}

/** Finds the header row: the row within the first 30 that matches the most known column names. */
export function detectHeader(rows: Cell[][]): { headerRow: number; mapping: ColumnMapping } | null {
  let best: { headerRow: number; mapping: ColumnMapping; score: number } | null = null;
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const mapping = suggestMapping(rows[r]!);
    const score = Object.keys(mapping).length;
    if (score >= 2 && (!best || score > best.score)) best = { headerRow: r, mapping, score };
  }
  return best ? { headerRow: best.headerRow, mapping: best.mapping } : null;
}

export function suggestMapping(header: Cell[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  // Exact matches first, then "starts with" matches, so "Rate" does not steal "Rate (Rs)".
  for (const pass of ["exact", "prefix"] as const) {
    for (const field of BOQ_FIELDS) {
      if (mapping[field] !== undefined) continue;
      for (let c = 0; c < header.length; c++) {
        if (used.has(c) || header[c] === null) continue;
        const h = norm(String(header[c]));
        const hit = SYNONYMS[field].some((syn) => (pass === "exact" ? h === syn : h.startsWith(`${syn} `) || h.startsWith(`${syn}(`)));
        if (hit) {
          mapping[field] = c;
          used.add(c);
          break;
        }
      }
    }
  }
  return mapping;
}

const UNIT_ALIASES: Record<string, string> = {
  cum: "m3", "cu.m": "m3", "cu m": "m3", cumt: "m3", m3: "m3", "m³": "m3", cbm: "m3",
  sqm: "m2", "sq.m": "m2", "sq m": "m2", "sq.mt": "m2", m2: "m2", "m²": "m2", sqmt: "m2",
  rmt: "m", rm: "m", "r.m": "m", rmtr: "m", m: "m", mtr: "m", metre: "m", meter: "m", lm: "m",
  mt: "MT", tonne: "MT", tonnes: "MT", ton: "MT", t: "MT", "m.t": "MT",
  kg: "kg", kgs: "kg",
  no: "No", nos: "No", "no.": "No", "nos.": "No", each: "No", ea: "No", number: "No",
  ls: "LS", "l.s": "LS", "lump sum": "LS", lumpsum: "LS",
  sqft: "sqft", "sq.ft": "sqft", "sft": "sqft", cft: "cft", rft: "rft",
  ltr: "L", litre: "L", l: "L",
  km: "km",
};

export function normalizeUnit(u: Cell): string | null {
  if (u === null) return null;
  const k = String(u).toLowerCase().replace(/\s+/g, " ").trim();
  return UNIT_ALIASES[k] ?? UNIT_ALIASES[k.replace(/\.$/, "")] ?? String(u).trim();
}

export function parseNumber(v: Cell): number | null {
  if (v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = v.replace(/[,₹\s]/g, "").replace(/^rs\.?/i, "");
  if (t === "" || t === "-") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** Codes like 1, 1.1, 2.3.4, also "A1" or "C-2". Excel turns "1.10" into 1.1; that cannot be recovered. */
function codeText(v: Cell): string | null {
  if (v === null) return null;
  if (typeof v === "number") return String(v);
  return v.replace(/\s+/g, "").replace(/\.$/, "") || null;
}

/** Lowercase letters or roman numerals, optionally bracketed: a, (b), iv. Uppercase single letters are section codes. */
const LETTER_CODE = /^\(?([a-z]|[ivx]{1,4})\)?$|^\(([A-Z])\)$/;
/** Alphanumeric codes such as A1, B-12 nest under their letter prefix (A, B). */
const ALNUM_CODE = /^([A-Za-z]+)[-\s]?\d+$/;
const SUBTOTAL = /^(sub[\s-]?total|total|grand total|carried (over|forward)|brought forward|c\/f|b\/f)\b/i;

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

export function interpretRows(rows: Cell[][], headerRow: number, mapping: ColumnMapping): ParseResult {
  const missing = REQUIRED_FIELDS.filter((f) => mapping[f] === undefined);
  if (missing.length) throw new Error(`Map these columns first: ${missing.join(", ")}`);
  const get = (row: Cell[], f: BoqField) => (mapping[f] === undefined ? null : row[mapping[f]!] ?? null);

  const items: ParsedItem[] = [];
  const skippedRows: ParseResult["skippedRows"] = [];
  let lastNumericCode: string | null = null;
  let last: ParsedItem | null = null;

  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r]!;
    const rowNumber = r + 1;
    if (row.every((c) => c === null)) continue;
    let code = codeText(get(row, "code"));
    const nameCell = get(row, "name");
    const name = nameCell === null ? null : String(nameCell).trim();
    const qtyRaw = get(row, "quantity");
    const rateRaw = get(row, "rate");

    if (!code && name && SUBTOTAL.test(name)) {
      skippedRows.push({ rowNumber, reason: "Subtotal row" });
      continue;
    }
    if (!code && !name) {
      skippedRows.push({ rowNumber, reason: "No code or description" });
      continue;
    }
    if (!code && name && qtyRaw === null && rateRaw === null && last) {
      // Continuation of the previous item's description over several rows.
      last.description = last.description ? `${last.description} ${name}` : name;
      continue;
    }

    const issues: ParsedItem["issues"] = [];
    if (code && LETTER_CODE.test(code)) {
      const m = LETTER_CODE.exec(code)!;
      const letter = (m[1] ?? m[2]!).toLowerCase();
      if (lastNumericCode) code = `${lastNumericCode}.${letter}`;
      else issues.push({ level: "error", message: `Sub-item "${code}" has no item above it` });
    }
    if (!code) {
      issues.push({ level: "error", message: "Item code is missing" });
      code = `ROW${rowNumber}`;
    }
    if (!LETTER_CODE.test(code.split(".").pop() ?? "")) lastNumericCode = code;

    const quantity = parseNumber(qtyRaw);
    const rate = parseNumber(rateRaw);
    const amount = parseNumber(get(row, "amount"));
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
      isLeaf: true,
      issues,
    };
    if (!name) issues.push({ level: "warning", message: "Description is empty; the code is used as the name" });
    items.push(item);
    last = item;
  }

  // Hierarchy from dotted codes; attach to the nearest existing ancestor.
  const byCode = new Map<string, ParsedItem>();
  for (const it of items) {
    if (byCode.has(it.code)) it.issues.push({ level: "error", message: `Code ${it.code} appears more than once (first on row ${byCode.get(it.code)!.rowNumber})` });
    else byCode.set(it.code, it);
  }
  for (const it of items) {
    const alnum = ALNUM_CODE.exec(it.code);
    if (alnum && byCode.has(alnum[1]!)) {
      it.parentCode = alnum[1]!;
      continue;
    }
    const parts = it.code.split(".");
    for (let n = parts.length - 1; n >= 1; n--) {
      const candidate = parts.slice(0, n).join(".");
      if (byCode.has(candidate)) {
        it.parentCode = candidate;
        if (n < parts.length - 1) it.issues.push({ level: "warning", message: `Parent ${parts.slice(0, parts.length - 1).join(".")} not found; placed under ${candidate}` });
        break;
      }
    }
  }
  const parents = new Set(items.map((i) => i.parentCode).filter(Boolean));
  let totalAmount = 0;
  for (const it of items) {
    it.isLeaf = !parents.has(it.code);
    if (it.isLeaf) {
      if (it.quantity === null && it.rate === null) {
        it.issues.push({ level: "warning", message: "Heading with no sub-items and no quantity" });
      } else {
        if (it.quantity === null) it.issues.push({ level: "error", message: "Quantity is missing" });
        if (it.rate === null) it.issues.push({ level: "warning", message: "Rate is missing" });
        if (!it.unit) it.issues.push({ level: "warning", message: "Unit is missing" });
      }
      if (it.quantity !== null && it.rate !== null) {
        const calc = it.quantity * it.rate;
        totalAmount += calc;
        if (it.amount !== null && Math.abs(calc - it.amount) > Math.max(1, Math.abs(it.amount) * 0.01)) {
          it.issues.push({ level: "warning", message: `Amount ${it.amount.toLocaleString("en-IN")} differs from quantity x rate (${calc.toLocaleString("en-IN", { maximumFractionDigits: 2 })})` });
        }
      }
    } else if (it.quantity !== null || it.rate !== null) {
      it.issues.push({ level: "warning", message: "Has sub-items, so its own quantity and rate are ignored; it shows the total of its sub-items" });
      it.quantity = null;
      it.rate = null;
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
