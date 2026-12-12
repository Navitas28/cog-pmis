/**
 * The import engine's pure steps (domain model 20.2, ADR 0021): where the header is, which column fills which field,
 * and what each data row does. No database: the service feeds in the file's cells and the existing records.
 */
import {
  businessKeyOf,
  decimal,
  type DefinitionContext,
  type EntityDefinition,
  type FieldDef,
  fieldHeader,
  type ImportIssue,
  importFields,
  matchColumns,
  SENSITIVITY_TAGS,
  type SensitivityTag,
  validateRow,
} from "@pmis/shared";
import type { ExistingRecord, Label, PlannedRow, RowFill } from "./adapter";
import type { ImportCell, ImportTable } from "./readers/reader";

/** Rows from the top of a sheet searched for the header row. */
const HEADER_SEARCH_ROWS = 30;

/** Header text as matched: lower case, punctuation and runs of spaces as one space (as matchColumns compares). */
export const normHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9.#]+/g, " ").trim();

/** Header cells of a row as text. */
export const headerCells = (table: ImportTable, row: number): (string | null)[] => (table.texts[row] ?? []).map((t) => (t === null ? null : t.trim() || null));

/** How many fields a row's cells name as headers, counting fields of every sensitivity so a hidden column still marks the header. */
function headerScore(def: EntityDefinition, headers: (string | null)[], label: Label): number {
  return Object.keys(matchColumns(def, headers, label, SENSITIVITY_TAGS)).length;
}

/**
 * The sheet and header row that look most like the entity: the row naming the most fields, in the first rows of each
 * sheet. Earlier sheets and rows win ties; with no match at all, the first row of the first sheet with data.
 */
export function detectLayout(def: EntityDefinition, sheets: { name: string; table: ImportTable }[], label: Label): { sheet: string; headerRow: number } {
  let best: { sheet: string; headerRow: number; score: number } | null = null;
  for (const { name, table } of sheets) {
    if (!table.rows.length) continue;
    for (let r = 0; r < Math.min(table.rows.length, HEADER_SEARCH_ROWS); r++) {
      const score = headerScore(def, headerCells(table, r), label);
      if (!best || score > best.score) best = { sheet: name, headerRow: r, score };
    }
  }
  return best ? { sheet: best.sheet, headerRow: best.headerRow } : { sheet: sheets[0]?.name ?? "", headerRow: 0 };
}

/**
 * Field key to column for a header row: the person's saved mapping first (a field takes the column whose header is
 * the one it was mapped to last time), then labels and aliases. Each column fills one field; only fields the role
 * sees are mapped.
 */
export function suggestMapping(def: EntityDefinition, headers: (string | null)[], label: Label, visible: readonly SensitivityTag[], saved: Record<string, string> | null): Record<string, number> {
  const fields = importFields(def, visible);
  const out: Record<string, number> = {};
  const used = new Set<number>();
  const norm = headers.map((h) => (h === null ? null : normHeader(h)));
  for (const f of fields) {
    const want = saved?.[f.key];
    if (!want) continue;
    const c = norm.findIndex((h, i) => h === want && !used.has(i));
    if (c >= 0) {
      out[f.key] = c;
      used.add(c);
    }
  }
  const rest = headers.map((h, i) => (used.has(i) ? null : h));
  const matched = matchColumns({ ...def, fields: fields.filter((f) => out[f.key] === undefined) }, rest, label, visible);
  return { ...out, ...matched };
}

/** Columns whose header names a field the role does not see: they are never read, and the dry run says so. */
export function ignoredColumns(def: EntityDefinition, headers: (string | null)[], label: Label, visible: readonly SensitivityTag[]): { column: number; header: string }[] {
  const seen = new Set(importFields(def, visible).map((f) => f.key));
  const all = matchColumns(def, headers, label, SENSITIVITY_TAGS);
  return Object.entries(all)
    .filter(([key]) => !seen.has(key))
    .map(([, column]) => ({ column, header: headers[column] ?? "" }))
    .sort((a, b) => a.column - b.column);
}

/** What a mapping saves for next time: field key to the normalised header of its column. */
export function mappingToSave(mapping: Record<string, number>, headers: (string | null)[]): Record<string, string> {
  return Object.fromEntries(Object.entries(mapping).flatMap(([k, c]) => (headers[c] ? [[k, normHeader(headers[c]!)]] : [])));
}

/**
 * Problems with a mapping before any row is read: unknown or hidden fields, columns outside the header, a column used
 * twice, and business-key fields that are required but not mapped (rows could not be matched).
 */
export function mappingProblems(def: EntityDefinition, mapping: Record<string, number>, columns: number, label: Label, visible: readonly SensitivityTag[]): string[] {
  const fields = new Map(importFields(def, visible).map((f) => [f.key, f]));
  const problems: string[] = [];
  const byColumn = new Map<number, string>();
  for (const [key, col] of Object.entries(mapping)) {
    const f = fields.get(key);
    if (!f) {
      problems.push(`"${key}" is not a column this file can fill.`);
      continue;
    }
    if (!Number.isInteger(col) || col < 0 || col >= columns) problems.push(`${fieldHeader(f, label)} is mapped to a column the sheet does not have.`);
    else if (byColumn.has(col)) problems.push(`${fieldHeader(f, label)} and ${byColumn.get(col)} are mapped to the same column.`);
    else byColumn.set(col, fieldHeader(f, label));
  }
  for (const k of def.businessKey) {
    const f = fields.get(k);
    if (f?.required && mapping[k] === undefined) problems.push(`Map a column to ${fieldHeader(f, label)}: rows are matched to existing records by it.`);
  }
  return problems;
}

/** The template's guidance row (each filled cell starts "Required." or "Optional."), skipped as data. */
export function isGuidanceRow(cells: (string | null)[]): boolean {
  const filled = cells.filter((c): c is string => !!c && c.trim() !== "");
  return filled.length > 0 && filled.every((c) => /^(required|optional)\./i.test(c.trim()));
}

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** Whether two values of a field are the same value: decimals by value, lists as sets, references in any case, empty as empty. */
export function sameValue(field: FieldDef, a: unknown, b: unknown): boolean {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  switch (field.type) {
    case "integer":
    case "quantity":
    case "money":
      try {
        return decimal.cmp(String(a), String(b)) === 0;
      } catch {
        return String(a) === String(b);
      }
    case "enum_list": {
      const set = (v: unknown) => [...new Set((Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()))].sort().join("\u0000");
      return set(a) === set(b);
    }
    case "boolean":
      return Boolean(a) === Boolean(b);
    case "date":
      return String(a).slice(0, 10) === String(b).slice(0, 10);
    default:
      // A reference names another record by its business key, which matches in any case.
      return field.references ? String(a).trim().toLowerCase() === String(b).trim().toLowerCase() : String(a).trim() === String(b).trim();
  }
}

/** The business key as people read it: the key fields' values joined by " / ". */
export function displayKey(def: EntityDefinition, values: Record<string, unknown>): string {
  return def.businessKey
    .map((k) => values[k])
    .filter((v) => !isBlank(v))
    .map(String)
    .join(" / ");
}

export interface PlanInput {
  definition: EntityDefinition;
  context: DefinitionContext & { label: Label };
  visible: readonly SensitivityTag[];
  table: ImportTable;
  headerRow: number;
  mapping: Record<string, number>;
  existing: readonly ExistingRecord[];
  /** The adapter's fill for blank values a new record takes from elsewhere, applied before matching. */
  fill?: RowFill;
}

/** The cell of a field: displayed text for text fields (so "1.10" keeps its zero), the value otherwise. */
function cellOf(field: FieldDef, table: ImportTable, row: number, col: number): ImportCell {
  const v = table.rows[row]?.[col] ?? null;
  if (field.type === "text" && v !== null) return table.texts[row]?.[col] ?? v;
  return v;
}

/**
 * Plans every data row under the header: validates the mapped cells against the definition (only fields the role
 * sees), matches the row to an existing record by business key, and decides create, update (only changed fields),
 * skip (nothing changes) or error. Empty rows and the template's guidance row are left out.
 */
export function planRows(input: PlanInput): PlannedRow[] {
  const { definition: def, context, visible, table, headerRow, mapping } = input;
  const label = context.label;
  const fields = importFields(def, visible).filter((f) => mapping[f.key] !== undefined);
  const mapped = { ...def, fields };
  const required = importFields(def, visible).filter((f) => f.required && mapping[f.key] === undefined);
  const columnOf = (key: string) => mapping[key] ?? null;

  const existing = new Map<string, ExistingRecord[]>();
  for (const r of input.existing) {
    const k = businessKeyOf(def, r.values);
    existing.set(k, [...(existing.get(k) ?? []), r]);
  }
  const seen = new Map<string, number>();
  const out: PlannedRow[] = [];

  for (let r = headerRow + 1; r < table.rows.length; r++) {
    const cells = fields.map((f) => cellOf(f, table, r, mapping[f.key]!));
    if (cells.every((c) => isBlank(c))) continue;
    if (r === headerRow + 1 && isGuidanceRow(fields.map((f) => table.texts[r]?.[mapping[f.key]!] ?? null))) continue;

    const raw = Object.fromEntries(fields.map((f, i) => [f.key, cells[i]]));
    const res = validateRow(mapped, raw, { ...context, visible });
    const issues: ImportIssue[] = res.ok ? [] : res.issues.map((i) => ({ field: i.field, column: columnOf(i.field), message: i.message }));
    const row: Record<string, unknown> = res.ok ? (input.fill ? input.fill(res.value) : res.value) : {};
    const plan: PlannedRow = { rowNumber: r + 1, action: "error", businessKey: "", matchKey: "", values: {}, row, recordId: null, before: null, existing: null, issues };
    out.push(plan);
    if (!res.ok) {
      // The cells as written, so the screen shows what is wrong where.
      plan.values = raw;
      plan.businessKey = displayKey(def, raw);
      continue;
    }
    plan.businessKey = displayKey(def, row);
    plan.matchKey = businessKeyOf(def, row);

    const first = seen.get(plan.matchKey);
    if (first !== undefined) {
      plan.issues.push({ field: def.businessKey[0] ?? "", column: columnOf(def.businessKey[0] ?? ""), message: `Row ${first} has the same ${keyHeaders(def, label)}; each row must be different.` });
      plan.values = { ...row };
      continue;
    }
    seen.set(plan.matchKey, plan.rowNumber);

    const matches = existing.get(plan.matchKey) ?? [];
    if (matches.length > 1) {
      plan.issues.push({ field: "", column: null, message: `${matches.length} existing records have this ${keyHeaders(def, label)}, so the row cannot tell which to update.` });
      plan.values = { ...row };
      continue;
    }
    const match = matches[0];
    if (!match) {
      for (const f of required) plan.issues.push({ field: f.key, column: null, message: `${fieldHeader(f, label)} is required for a new record; map a column to it.` });
      plan.values = { ...row };
      if (plan.issues.length) continue;
      plan.action = "create";
      continue;
    }
    plan.recordId = match.id;
    plan.existing = match.values;
    const changed = fields.filter((f) => !sameValue(f, row[f.key], match.values[f.key]));
    if (!changed.length) {
      plan.action = "skip";
      plan.values = { ...row };
      continue;
    }
    plan.action = "update";
    plan.values = Object.fromEntries(changed.map((f) => [f.key, row[f.key]]));
    plan.before = Object.fromEntries(changed.map((f) => [f.key, match.values[f.key] ?? null]));
  }
  return out;
}

/** The business key's headers, for messages ("code", "name"). */
function keyHeaders(def: EntityDefinition, label: Label): string {
  return def.businessKey
    .map((k) => def.fields.find((f) => f.key === k))
    .filter((f): f is FieldDef => !!f)
    .map((f) => fieldHeader(f, label).toLowerCase())
    .join(" and ");
}

/** Rows that gained issues (from the adapter's check) become error rows, keeping their values for the log. */
export function settle(rows: PlannedRow[]): void {
  for (const r of rows) {
    if (!r.issues.length || r.action === "error") continue;
    r.action = "error";
    r.values = { ...r.row };
    r.before = null;
  }
}

export function countActions(rows: readonly PlannedRow[]) {
  const counts = { create: 0, update: 0, skip: 0, error: 0 };
  for (const r of rows) counts[r.action]++;
  return counts;
}
