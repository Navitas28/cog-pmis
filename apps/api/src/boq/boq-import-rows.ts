/**
 * Reading a BOQ sheet into item records for the import engine (domain model 20.2, ADR 0021): the BOQ import adapter's
 * `read`. Pure functions (no database), so they are unit tested directly.
 *
 * Patterns handled, all seen in real contractor files:
 * - title rows above the header, merged cells, notes rows, descriptions continued on the rows below
 * - codes split over two columns ("EXV-" + "1"), sections like "EXV-000", letter sub-items in their own column ("a)")
 * - dotted codes (1 > 1.1 > 1.1.a), lettered sections (A > A1), "1.10" stored by Excel as the number 1.1
 * - "R/o" (rate only) instead of a quantity
 * - quantity columns per location (Podium, Tower A ... Tower E) next to the total quantity
 * - subtotal, total and tax rows
 * - unit spellings (Cum, Sq.m, Nos) normalised
 */
import { decimal, defineEntity, inSentence, type EntityDefinition, type FieldDef, fieldOf, type ImportIssue, matchColumns, SENSITIVITY_TAGS, type SensitivityTag, seesDefinedField } from "@pmis/shared";
import type { ExistingRecord, SourceRow } from "../imports/adapter";
import type { ImportCell, ImportTable } from "../imports/readers/reader";

/** Field keys of quantity-per-location columns: "location." and the location's code. */
export const LOCATION_FIELD_PREFIX = "location.";
export const isLocationField = (key: string) => key.startsWith(LOCATION_FIELD_PREFIX);

/**
 * The BOQ item definition with a quantity field per location of the project ("Tower A"), so a column of quantities
 * per location is matched like any other: by the location's name or code, exactly (a short code must not catch a
 * longer header), or chosen on the mapping step. The quantities become the item's allocations at those locations.
 */
export function withLocationFields(def: EntityDefinition, nodes: readonly { code: string; name: string }[], groupLabel: string): EntityDefinition {
  if (!nodes.length) return def;
  // A name several locations share (Floor 1 of each tower) names none of them: those match by code only.
  const names = new Map<string, number>();
  for (const n of nodes) names.set(n.name.toLowerCase(), (names.get(n.name.toLowerCase()) ?? 0) + 1);
  const fields: FieldDef[] = nodes.map((n) => ({
    key: `${LOCATION_FIELD_PREFIX}${n.code}`,
    label: names.get(n.name.toLowerCase())! > 1 ? `${n.name} (${n.code})` : n.name,
    type: "quantity",
    unit: { field: "unit" },
    source: "input",
    leafOnly: true,
    validation: { min: 0 },
    aliases: n.code.toLowerCase() === n.name.toLowerCase() ? [] : [n.code],
    matchExact: true,
    group: groupLabel,
    exported: false,
    help: `Quantity at ${n.name} (${n.code}); becomes its allocation there`,
  }));
  return defineEntity({ ...def, fields: [...def.fields, ...fields] });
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

export function normalizeUnit(u: ImportCell): string | null {
  if (u === null || u === "") return null;
  const k = String(u).toLowerCase().replace(/\s+/g, " ").trim();
  return UNIT_ALIASES[k] ?? UNIT_ALIASES[k.replace(/\.$/, "")] ?? String(u).trim();
}

/** "R/o", "RO", "Rate only": the item is priced but has no quantity yet. */
const RATE_ONLY = /^(r\s*\/\s*o|r\.?o\.?|rate\s*only)$/i;

/** A number written with thousands separators, a rupee sign or "Rs.", as a plain number text; null when empty. */
function numberText(v: ImportCell): string | null {
  if (v === null || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  const t = v.replace(/[,₹\s]/g, "").replace(/^rs\.?/i, "");
  return t === "" || t === "-" || t === "--" ? null : t;
}

/** The value of a number cell for the reading's own sums and comparisons; NaN when it is not a number. */
function numberOf(v: ImportCell): number | null {
  const t = numberText(v);
  return t === null ? null : Number.isFinite(Number(t)) ? Number(t) : NaN;
}

/** The cell as the engine validates it: numbers stay numbers, number text without separators, anything else as written. */
function numberCell(v: ImportCell): ImportCell {
  if (typeof v !== "string") return v;
  const t = numberText(v);
  return t !== null && Number.isFinite(Number(t)) ? t : v.trim() || null;
}

/** A quantity as an exact decimal (Excel numbers rounded to 4 places, as the engine stores them). */
const exactQuantity = (v: ImportCell) => {
  const n = numberOf(v);
  return n === null || Number.isNaN(n) ? null : decimal.norm(n.toFixed(4));
};

const LETTER_CODE = /^\(?([a-z]|[ivx]{1,4})\)?\.?$|^\(([A-Z])\)$/;
/** Trade-prefixed codes: EXV-1, CON.007, WTP 12. Group 1 is the prefix, group 2 the number. */
const ALNUM_CODE = /^([A-Za-z]+)[-.\s/]?(\d+)$/;
/** Section codes: EXV-000, CON-0, FW-ooo (letter o typed for zero). */
const SECTION_CODE = /^([A-Za-z]+)[-.\s/]?([0oO]+)$/;
const SUMMARY_ROW = /^(sub[\s-]?total|total|grand total|net total|service tax|vat\b|gst\b|tax\b|cess\b|carried (over|forward)|brought forward|c\/f|b\/f|less\b|add\b)/i;
/** Bullet markers used in the code column for description lines: "-", "•", "*". */
const BULLET = /^[-\u2013\u2014\u2022*\u00b7]+$/;
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const NOTE_ROW = /^(notes?\b|n\.?b\.?\b|general notes|specifications?\b)/i;

function joinCode(parts: (string | null)[]): string | null {
  const p = parts.map((x) => (x === null ? "" : x.replace(/\s+/g, ""))).filter(Boolean);
  if (!p.length) return null;
  let out = p[0]!;
  for (const next of p.slice(1)) out = /[-/.]$/.test(out) ? `${out}${next}` : LETTER_CODE.test(next) ? `${out}.${LETTER_CODE.exec(next)![1] ?? LETTER_CODE.exec(next)![2]}` : `${out}.${next}`;
  return out.replace(/\.$/, "");
}

/**
 * The amount column of a header row, for a role that sees amounts: no import writes it (amount is quantity x rate),
 * but it marks total rows and is checked against quantity x rate. Matched among every field, so a quantity column
 * named "Total qty" is not taken for it.
 */
export function amountColumn(def: EntityDefinition, headers: (string | null)[], label: (key: string, form: "one" | "many") => string, visible: readonly SensitivityTag[]): number | null {
  const amount = fieldOf(def, "amount");
  if (!amount || !seesDefinedField(amount, visible)) return null;
  const all = { ...def, fields: def.fields.map((f) => ({ ...f, source: "input" as const })) };
  return matchColumns(all, headers, label, SENSITIVITY_TAGS).amount ?? null;
}

/** What the reading needs besides the sheet. */
export interface BoqReadInput {
  table: ImportTable;
  headerRow: number;
  /** Field key to column, of the fields the role sees (location fields included). */
  mapping: Record<string, number>;
  /** The BOQ's items, for parents named by a code that is not in the file. */
  existing: readonly ExistingRecord[];
  /** The column of the amount, when the role sees contract money: it marks total rows and is checked against quantity x rate. */
  amountColumn?: number | null;
  /** The project's label helper, for domain words in messages. */
  label: (key: string, form: "one" | "many") => string;
}

/** An item as the reading builds it, before it becomes a source row. */
interface Item {
  rowNumber: number;
  code: string;
  name: string | null;
  description: string | null;
  cells: Record<string, ImportCell>;
  quantity: number | null;
  rate: number | null;
  amount: number | null;
  rateOnly: boolean;
  /** Quantity per location field key, of the cells with a positive quantity. */
  locations: Record<string, string>;
  parentCode: string | null;
  /** The parent came from a mapped parent code column, not from the code. */
  explicitParent: boolean;
  issues: ImportIssue[];
}

const warn = (field: string, message: string): ImportIssue => ({ field, column: null, message, level: "warning" });
const error = (field: string, message: string): ImportIssue => ({ field, column: null, message });

/**
 * The item records of a BOQ sheet, one per item in file order, and the rows that are not items (totals, notes) as
 * ignored rows with the reason. Each record carries the cells of its mapped fields, the parent code worked out from
 * the codes (unless a parent code column gives it), and warnings for what the reading made of it.
 */
export function readBoqRows(input: BoqReadInput): SourceRow[] {
  const { table, headerRow, mapping, label } = input;
  const subItem = label("sub_item", "one");
  const rows = table.rows;
  const header = rows[headerRow] ?? [];
  const locationFields = Object.keys(mapping).filter(isLocationField);
  const locationColumns = locationFields.map((k) => mapping[k]!);
  const col = (field: string) => mapping[field];
  const get = (r: number, field: string): ImportCell => (col(field) === undefined ? null : (rows[r]?.[col(field)!] ?? null));
  const has = (field: string) => col(field) !== undefined;
  const amountAt = (r: number) => (input.amountColumn === null || input.amountColumn === undefined ? null : (rows[r]?.[input.amountColumn] ?? null));

  // The code may continue into following columns with no header of their own (for example "EXV-" | "1" | "a)").
  const mapped = new Set<number>([...Object.values(mapping), ...(input.amountColumn != null ? [input.amountColumn] : [])]);
  const codeCols = has("code") ? [col("code")!] : [];
  if (has("code")) for (let c = col("code")! + 1; c < header.length && (header[c] === null || header[c] === undefined) && !mapped.has(c); c++) codeCols.push(c);
  const codeAt = (r: number) => joinCode(codeCols.map((c) => table.texts[r]?.[c] ?? (rows[r]![c] === null ? null : String(rows[r]![c]))));
  const read = [...mapped, ...codeCols];

  const out: (SourceRow | Item)[] = [];
  const items: Item[] = [];
  let lastMainCode: string | null = null;
  let lastMain: Item | null = null;
  let last: Item | null = null;
  /** Sub-items created so far under each main item, for numbering unlabelled sub-item rows. */
  const childCount = new Map<string, number>();
  const seen = new Set<string>();
  const lastChildOf = new Map<string, string>();

  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r]!;
    const rowNumber = r + 1;
    if (read.every((c) => row[c] === null || row[c] === undefined || row[c] === "")) continue;
    // The template's guidance row under the header ("Required. Text.").
    if (r === headerRow + 1 && read.filter((c) => table.texts[r]?.[c]).every((c) => /^(required|optional)\./i.test(table.texts[r]![c]!.trim()))) continue;
    let rawCode = codeAt(r);
    if (rawCode && BULLET.test(rawCode)) rawCode = null;
    const nameCell = get(r, "name");
    const name = nameCell === null ? null : String(nameCell).replace(/\s+/g, " ").trim() || null;
    const qtyRaw = get(r, "quantity");
    const rateRaw = get(r, "rate");
    const amountRaw = amountAt(r);
    const hasLocationQty = locationColumns.some((c) => typeof row[c] === "number");

    // A row left out keeps its text, so the check shows which row it was ("Sub Total - Earthwork").
    const asWritten: Record<string, ImportCell> = name ? { name } : {};
    if (!rawCode && (!name || SUMMARY_ROW.test(name))) {
      out.push({ rowNumber, cells: asWritten, ignored: name ? "Total or tax row" : "No code or description" });
      continue;
    }
    if (!rawCode && qtyRaw === null && rateRaw === null && !hasLocationQty) {
      if (!last || (name && (NOTE_ROW.test(name) || name.length > 400))) {
        out.push({ rowNumber, cells: asWritten, ignored: "Note" });
        continue;
      }
      if (amountRaw !== null) {
        out.push({ rowNumber, cells: asWritten, ignored: "Total or tax row" });
        continue;
      }
      last.description = last.description ? `${last.description} ${name}` : name;
      continue;
    }

    const issues: ImportIssue[] = [];
    if (!rawCode) {
      // A priced line with no code. Under a heading-like item (no quantity or rate of its own) or after its
      // sub-items, it is an unlabelled sub-item: number it. Otherwise leave it out and say so.
      const underHeading = lastMain && lastMainCode && (last === lastMain ? lastMain.quantity === null && lastMain.rate === null && !lastMain.rateOnly : last?.code.startsWith(`${lastMainCode}.`));
      if (underHeading) {
        const n = (childCount.get(lastMainCode!) ?? 0) + 1;
        rawCode = `${lastMainCode}.${LETTERS[n - 1] ?? n}`;
        issues.push(warn("code", `No code in the file; numbered as ${rawCode}`));
      } else {
        out.push({ rowNumber, cells: asWritten, ignored: rateRaw !== null || amountRaw !== null ? "Priced row without a code (check in Excel)" : "Quantity-only row without a code" });
        continue;
      }
    }
    if (LETTER_CODE.test(rawCode)) {
      const m = LETTER_CODE.exec(rawCode)!;
      const letter = (m[1] ?? m[2]!).toLowerCase();
      if (lastMainCode) rawCode = `${lastMainCode}.${letter}`;
      else issues.push(error("code", `${subItem} "${rawCode}" has no ${inSentence(label("boq_item", "one"))} above it`));
    }
    let code: string = rawCode;
    // A sub-item letter repeated under the same item (two "c)") is a typing slip; keep both as c and c2.
    if (seen.has(code) && lastMainCode && code.startsWith(`${lastMainCode}.`) && LETTER_CODE.test(code.slice(lastMainCode.length + 1))) {
      let k = 2;
      while (seen.has(`${code}${k}`)) k++;
      issues.push(warn("code", `${subItem} letter repeated in the file; saved as ${code}${k}`));
      code = `${code}${k}`;
    }
    // Excel stores "1.10" as the number 1.1. If 1.1 is already used and the previous sibling was 1.9, read it as 1.10.
    if (seen.has(code) && /^\d+(\.\d+)+$/.test(code)) {
      const parent = code.slice(0, code.lastIndexOf("."));
      const prevSibling = lastChildOf.get(parent);
      const candidate: string = `${code}0`;
      const prevLast = prevSibling ? Number(prevSibling.split(".").pop()) : NaN;
      if (Number(candidate.split(".").pop()) === prevLast + 1 && !seen.has(candidate)) {
        issues.push(warn("code", `Code read as ${candidate} (Excel showed ${code})`));
        code = candidate;
      }
    }
    // A sub-item is a lettered child of the current main item (1.1.a, EXV-1.b2); dotted numbers (1.1) are main items.
    const isSub = !!lastMainCode && code.startsWith(`${lastMainCode}.`) && /^([a-z]|[ivx]{1,4})\d*$/.test(code.slice(lastMainCode.length + 1));
    if (!isSub && !LETTER_CODE.test(code.split(".").pop() ?? "")) lastMainCode = code;
    if (isSub) childCount.set(lastMainCode!, (childCount.get(lastMainCode!) ?? 0) + 1);
    if (code.includes(".")) lastChildOf.set(code.slice(0, code.lastIndexOf(".")), code);

    const rateOnly = typeof qtyRaw === "string" && RATE_ONLY.test(qtyRaw.trim());
    const cells: Record<string, ImportCell> = { code };
    if (has("name")) {
      cells.name = name ?? code;
      if (!name) issues.push(warn("name", "Description is empty; the code is used as the name"));
    }
    if (has("unit")) cells.unit = normalizeUnit(get(r, "unit"));
    if (has("quantity")) cells.quantity = rateOnly ? null : numberCell(qtyRaw);
    if (has("rate")) cells.rate = numberCell(rateRaw);
    // An empty budget or category cell keeps what is stored (people set them on screen), as the old importer did.
    for (const f of ["budgetQuantity", "budgetRate"]) if (has(f) && get(r, f) !== null) cells[f] = numberCell(get(r, f));
    if (has("category") && get(r, "category") !== null) cells.category = String(get(r, "category")).trim();
    if (has("description")) cells.description = get(r, "description");
    const parentCell = get(r, "parentCode");
    const explicit = parentCell === null ? null : String(table.texts[r]?.[col("parentCode")!] ?? parentCell).trim() || null;
    const locations: Record<string, string> = {};
    for (const k of locationFields) {
      cells[k] = numberCell(row[mapping[k]!] ?? null);
      const q = exactQuantity(row[mapping[k]!] ?? null);
      if (q !== null && decimal.cmp(q, "0") > 0) locations[k] = q;
    }
    const quantity = rateOnly ? null : numberOf(qtyRaw);
    const rate = numberOf(rateRaw);
    const amount = numberOf(amountRaw);

    const item: Item = {
      rowNumber,
      code,
      name,
      description: has("description") && get(r, "description") !== null ? String(get(r, "description")).trim() || null : null,
      cells,
      quantity: Number.isNaN(quantity) ? null : quantity,
      rate: Number.isNaN(rate) ? null : rate,
      amount: Number.isNaN(amount) ? null : amount,
      rateOnly,
      locations,
      parentCode: explicit,
      explicitParent: explicit !== null,
      issues,
    };
    out.push(item);
    items.push(item);
    seen.add(code);
    last = item;
    if (code === lastMainCode) lastMain = item;
  }

  deriveParents(items, input.existing);

  // Items that are parents: of an item in the file, or of an existing item the file does not mention.
  const fileCodes = new Set(items.map((i) => i.code.toLowerCase()));
  const parents = new Set(items.flatMap((i) => (i.parentCode ? [i.parentCode.toLowerCase()] : [])));
  for (const e of input.existing) {
    const p = e.values.parentCode;
    if (p && !fileCodes.has(String(e.values.code).toLowerCase())) parents.add(String(p).toLowerCase());
  }
  for (const it of items) finishItem(it, !parents.has(it.code.toLowerCase()), { has, locationFields, label });

  return out.map((o) => {
    if (!("code" in o)) return o;
    const cells: Record<string, ImportCell> = { ...o.cells, parentCode: o.parentCode };
    if (o.description !== null || has("description")) cells.description = o.description;
    return { rowNumber: o.rowNumber, cells, issues: o.issues };
  });
}

/**
 * Parents from the codes: dotted codes (1.2 under 1), lettered sections (A1 under A) and "-000" sections (EXV-1 under
 * EXV-000), among the file's items and then the BOQ's existing items. A parent code column, where given, wins.
 */
function deriveParents(items: Item[], existing: readonly ExistingRecord[]) {
  const known = new Map<string, string>();
  for (const it of items) if (!known.has(it.code.toLowerCase())) known.set(it.code.toLowerCase(), it.code);
  const existingCodes = existing.map((e) => String(e.values.code));
  for (const c of existingCodes) if (!known.has(c.toLowerCase())) known.set(c.toLowerCase(), c);
  const sections = new Map<string, string>();
  for (const c of [...items.map((i) => i.code), ...existingCodes]) {
    const m = SECTION_CODE.exec(c);
    if (m && !sections.has(m[1]!.toUpperCase())) sections.set(m[1]!.toUpperCase(), c);
  }
  for (const c of [...items.map((i) => i.code), ...existingCodes]) if (/^[A-Za-z]+$/.test(c) && !sections.has(c.toUpperCase())) sections.set(c.toUpperCase(), c);
  const sectionFor = (prefix: string) => sections.get(prefix.toUpperCase());

  for (const it of items) {
    if (it.explicitParent) continue;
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
      const candidate = known.get(parts.slice(0, n).join(".").toLowerCase());
      if (candidate) {
        it.parentCode = candidate;
        found = true;
        if (n < parts.length - 1) it.issues.push(warn("code", `Parent ${parts.slice(0, parts.length - 1).join(".")} not found; placed under ${candidate}`));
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
}

const LEAF_FIELDS = ["unit", "quantity", "rate", "budgetQuantity", "budgetRate"] as const;

/** Leaf checks (quantity, rate, unit, location quantities, amount) and, on parents, leaf fields emptied. */
function finishItem(it: Item, isLeaf: boolean, opts: { has: (field: string) => boolean; locationFields: string[]; label: BoqReadInput["label"] }) {
  const subs = inSentence(opts.label("sub_item", "many"));
  const locSum = Object.values(it.locations).length ? decimal.sum(Object.values(it.locations)) : null;
  if (!isLeaf) {
    if (it.quantity !== null || it.rate !== null) it.issues.push(warn("quantity", `Has ${subs}, so its own quantity and rate are ignored; it shows the total of its ${subs}`));
    for (const f of LEAF_FIELDS) if (opts.has(f)) it.cells[f] = null;
    for (const k of opts.locationFields) it.cells[k] = null;
    return;
  }
  let quantity = it.quantity;
  if (quantity === null && locSum !== null && !it.rateOnly) {
    it.cells.quantity = locSum;
    quantity = Number(locSum);
  }
  let rateOnly = it.rateOnly;
  // Rate given, quantity blank and no amount: priced but not yet quantified, same as "R/o".
  if (!rateOnly && quantity === null && it.rate !== null && !it.amount) rateOnly = true;
  if (rateOnly) {
    it.issues.push(warn("quantity", "Rate-only item: no quantity yet"));
  } else if (quantity === null && it.rate === null) {
    if (opts.has("quantity") || opts.has("rate")) it.issues.push(warn("quantity", `Heading with no ${subs} and no quantity`));
  } else {
    if (quantity === null) it.issues.push(error("quantity", "Quantity is missing"));
    if (it.rate === null && opts.has("rate")) it.issues.push(warn("rate", "Rate is missing"));
  }
  if (opts.has("unit") && !it.cells.unit && (quantity !== null || rateOnly)) it.issues.push(warn("unit", "Unit is missing"));
  if (locSum !== null && quantity !== null && Math.abs(Number(locSum) - quantity) > Math.max(0.01, quantity * 0.001)) {
    it.issues.push(warn("quantity", `Quantities per ${inSentence(opts.label("location", "one"))} add up to ${round(Number(locSum))}, total quantity says ${round(quantity)}`));
  }
  if (quantity !== null && it.rate !== null && it.amount !== null) {
    const calc = quantity * it.rate;
    if (Math.abs(calc - it.amount) > Math.max(1, Math.abs(it.amount) * 0.01)) {
      it.issues.push(warn("rate", `Amount ${it.amount.toLocaleString("en-IN")} differs from quantity x rate (${calc.toLocaleString("en-IN", { maximumFractionDigits: 2 })})`));
    }
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;
