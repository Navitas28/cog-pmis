/**
 * Entity definitions (domain model 20.1, ADR 0021): one description of a bulk-editable entity drives Excel export,
 * import templates, column matching, row validation, business-key matching and field visibility.
 *
 * A definition describes the entity as people see it in a sheet: fields are keyed by the name the API uses in its
 * records, references to other entities are by their business key (an allocation names its item by code, not by id),
 * and system-maintained fields sit beside the fields people enter so an export can show both.
 */
import { z } from "zod";
import type { ModuleKey } from "../access.js";
import { decimal } from "../decimal.js";
import { resolveLabel, withLabels } from "../labels.js";
import type { FieldTag, SensitivityTag } from "../sensitivity.js";
import type { DateOrder } from "../settings.js";
import { categoriesOf, type VerticalPack } from "../verticals.js";

/** The entities with a definition. Keys are fixed internal keys, also used as audit entity types of exports. */
export const ENTITY_KEYS = ["boq_item", "allocation", "activity", "location_node", "party"] as const;
export type EntityKey = (typeof ENTITY_KEYS)[number];

/**
 * Field types. Quantities and money are exact decimal strings, never floats: quantity has up to 4 decimals, money 2.
 * A date is YYYY-MM-DD. An enum holds one allowed value, an enum list several (written comma-separated in a cell).
 */
export const FIELD_TYPES = ["text", "integer", "quantity", "money", "date", "boolean", "enum", "enum_list"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Decimals a numeric field keeps (matches the numeric columns: qty 4, money 2). */
export const FIELD_SCALE: Partial<Record<FieldType, number>> = { quantity: 4, money: 2, integer: 0 };

/**
 * Where a field's value comes from.
 * - input: entered by people (an import column, an editable grid cell).
 * - computed: worked out from other fields of the row by the field's formula; never imported.
 * - system: maintained by the system (status, quantity done, the name of a referenced item); never imported.
 */
export type FieldSource = "input" | "computed" | "system";

/**
 * Allowed values: a fixed list of keys, or a list taken from the project's vertical pack (node types, layers, item
 * categories), so core definitions name no vertical words. Each value is a key; people see the label of the key.
 */
export type AllowedValues = readonly string[] | { from: "node_types" | "layers" | "categories" };

/** Unit of a numeric field, for headers and guidance: money is in the tenant's currency; { field } names the row's own unit field. */
export type FieldUnit = "currency" | "metre" | "day" | "percent" | { field: string };

/** A field whose value is worked out from other fields of the row (domain model 20.1). No free-form formulas. */
export interface ComputedField {
  /** The formula as people read it, with {label key} placeholders, for guidance and the grid editor. */
  formula: string;
  /** Fields it reads; a change to one of them recomputes it. */
  inputs: readonly string[];
  /** Exact computation on decimal strings. Null when an input it needs is missing. */
  compute: (row: Readonly<Record<string, unknown>>) => string | null;
}

export interface FieldValidation {
  min?: number;
  /** Greater than zero. */
  positive?: boolean;
  max?: number;
  maxLength?: number;
  /** A pattern the text must match, with a message for people. */
  pattern?: { regex: string; message: string };
}

export interface FieldDef {
  /** Fixed internal key; the property name in API records. Custom fields are prefixed "custom." (withCustomFields). */
  key: string;
  /** Column header with {label key} placeholders, filled through the label helper (withLabels). */
  label: string;
  type: FieldType;
  unit?: FieldUnit;
  source: FieldSource;
  /** An import row must give it (when creating; an update may leave it out). */
  required?: boolean;
  allowed?: AllowedValues;
  /** Labels of allowed values that have no label key of their own (cost curves, statuses); others use the label helper. */
  valueLabels?: Readonly<Record<string, string>>;
  validation?: FieldValidation;
  computed?: ComputedField;
  /** The value is the business key of another entity (an allocation's item code); an import resolves it. */
  references?: { entity: EntityKey; field: string };
  /** Tree entities: only leaf rows carry the field; parents leave it empty (a parent item has no quantity of its own). */
  leafOnly?: boolean;
  /** Tree entities: a parent's value is the sum of its children's. */
  rollup?: "sum";
  /** Sensitivity tag (ADR 0019): a role without it gets no column, no cell and no response field for it. */
  sensitivity?: FieldTag;
  /** Other headers that name this column in files people already have, matched case- and space-insensitively. */
  aliases?: readonly string[];
  /** Matched to a header only when equal, never by its start: short names (a location code "A") would catch longer headers ("Amount"). */
  matchExact?: boolean;
  /**
   * Import fields people are not asked to fill: matched to their column by name as any field, but never offered on the
   * mapping step or as a template column. Two kinds: fields only a file reader writes (a schedule file's source
   * fields, as JSON, shown by the import's check step as a list of codes) and fields the import looks up (`lookedUp`).
   */
  importHidden?: boolean;
  /** With importHidden: the import fills the field from a lookup, and its check step shows the value as plain text, also when the file has no such column. */
  lookedUp?: boolean;
  /** Import fields shown together under this heading on the mapping step, only when matched or added (quantities per location). */
  group?: string;
  /** One line of guidance for the template, with {label key} placeholders. */
  help?: string;
  /** In Excel exports (default true). Fields kept only for responses or imports set false. */
  exported?: boolean;
  /** Column width in characters for Excel. */
  width?: number;
  /** A field added by a vertical pack or tenant (withCustomFields); stored in the entity's custom field storage. */
  custom?: boolean;
}

export interface EntityDefinition {
  key: EntityKey;
  /** Label key of the entity (a row is one of these). */
  labelKey: string;
  /** Sheet and file title with {label key} placeholders. */
  title: string;
  /** Short file name stem for exports and templates, without project code. */
  fileName: string;
  /** Module whose actions guard it: view to list, export to export, create to import (ADR 0019). */
  module: ModuleKey;
  /** Project records, or tenant records shared by all projects. */
  scope: "project" | "tenant";
  /**
   * Fields that identify a row within its scope, so a re-import updates instead of duplicating (domain model 20.2).
   * Several fields form a composite key; empty values count as equal.
   */
  businessKey: readonly string[];
  /** Tree entities: rows come in outline order; depthField gives the level, leafField whether the row has children. */
  tree?: { depthField: string; leafField: string; indentField: string };
  /** Fields a free-text search of the screen matches, so an export takes the same search. */
  search: readonly string[];
  fields: readonly FieldDef[];
  /**
   * Custom field hook (domain model 20.1): where fields added by vertical packs and tenants are stored, or null when
   * the entity has no storage for them yet.
   */
  customFields: { storage: string } | null;
}

/**
 * What an Excel export needs of an entity: a title, its fields and, for trees, how rows nest. A record that is only
 * exported, never imported or edited in a grid (the snag list), is described by this alone, without an entity key.
 */
export type ExportDefinition = Pick<EntityDefinition, "title" | "fields" | "tree">;

/** What allowed values, labels and dates resolve against: the project's vertical pack, the label helper and the date order. */
export interface DefinitionContext {
  pack?: VerticalPack | null;
  label?: (key: string, form: "one" | "many") => string;
  /** How numeric text dates (03/04/2026) are read: the project's date order setting. Default day first. */
  dateOrder?: DateOrder;
}

/** Defines an entity, checking that its business key, search, tree and computed inputs name its own fields. */
export function defineEntity(def: EntityDefinition): EntityDefinition {
  const keys = new Set(def.fields.map((f) => f.key));
  if (keys.size !== def.fields.length) throw new Error(`${def.key}: duplicate field keys`);
  const named = [...def.businessKey, ...def.search, ...(def.tree ? [def.tree.depthField, def.tree.leafField, def.tree.indentField] : []), ...def.fields.flatMap((f) => f.computed?.inputs ?? [])];
  for (const k of named) if (!keys.has(k)) throw new Error(`${def.key}: unknown field ${k}`);
  for (const f of def.fields) {
    if ((f.source === "computed") !== !!f.computed) throw new Error(`${def.key}.${f.key}: computed fields need a formula, and only they`);
    if ((f.type === "enum" || f.type === "enum_list") && !f.allowed) throw new Error(`${def.key}.${f.key}: enum fields need allowed values`);
  }
  return def;
}

export const fieldOf = (def: EntityDefinition, key: string): FieldDef | undefined => def.fields.find((f) => f.key === key);

const tagOf = (tag: FieldTag, row: Record<string, unknown>): SensitivityTag => (typeof tag === "function" ? tag(row) : tag);

/** Whether a role with these tags sees the field (for every row: a row-dependent tag needs both). */
export function seesDefinedField(field: FieldDef, visible: readonly SensitivityTag[]): boolean {
  if (!field.sensitivity) return true;
  if (typeof field.sensitivity !== "function") return visible.includes(field.sensitivity);
  return (["in", "out"] as const).every((direction) => visible.includes(tagOf(field.sensitivity!, { direction })));
}

/** The sensitive fields of a definition, by key, as the sensitivity registry lists them (SENSITIVE_FIELDS). */
export function sensitivityOf(def: EntityDefinition): Record<string, FieldTag> {
  return Object.fromEntries(def.fields.flatMap((f) => (f.sensitivity ? [[f.key, f.sensitivity]] : [])));
}

/** Columns of an export: exported fields the role sees, in definition order. A hidden field has no column at all. */
export function exportFields(def: ExportDefinition, visible: readonly SensitivityTag[]): FieldDef[] {
  return def.fields.filter((f) => f.exported !== false && seesDefinedField(f, visible));
}

/** Columns of an import template: input fields the role sees. */
export function importFields(def: EntityDefinition, visible: readonly SensitivityTag[]): FieldDef[] {
  return def.fields.filter((f) => f.source === "input" && seesDefinedField(f, visible));
}

/** The allowed value keys of a field, resolved against the project's vertical pack. Null for a free field. */
export function allowedValues(field: FieldDef, ctx: DefinitionContext = {}): string[] | null {
  const a = field.allowed;
  if (!a) return null;
  if (Array.isArray(a)) return [...a];
  const pack = ctx.pack;
  if (!pack) return null;
  const { from } = a as { from: "node_types" | "layers" | "categories" };
  if (from === "categories") return categoriesOf(pack);
  return from === "node_types" ? pack.nodeTypes.map((t) => t.key) : pack.layers.map((l) => l.key);
}

/** What people see for an allowed value: the field's own label for it, or the label of the key. */
export function valueLabel(field: FieldDef, key: string, label: (key: string, form: "one" | "many") => string): string {
  return field.valueLabels?.[key] ?? label(key, "one");
}

/** Business key of a row, for matching it to an existing record: key fields joined, empty values as "". */
export function businessKeyOf(def: EntityDefinition, row: Readonly<Record<string, unknown>>): string {
  return def.businessKey.map((k) => (row[k] === null || row[k] === undefined ? "" : String(row[k]).trim().toLowerCase())).join("\u0000");
}

/** The row with its computed fields worked out from its other fields. */
export function computeRow<T extends Record<string, unknown>>(def: EntityDefinition, row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const f of def.fields) if (f.computed) out[f.key] = f.computed.compute(out);
  return out as T;
}

/** A product of two decimal fields, for computed fields such as amount = quantity x rate. */
export function product(a: unknown, b: unknown): string | null {
  if (a === null || a === undefined || a === "" || b === null || b === undefined || b === "") return null;
  return decimal.round(decimal.mul(String(a), String(b)), 2);
}

const normHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9.#]+/g, " ").trim();

/**
 * Matches the columns of a file to fields: each field takes the first column whose header is its label or one of its
 * aliases, exact matches before "starts with" ones, and a column is used once. Columns in `exactOnly` (named by
 * people in the source file, such as a schedule's activity codes) match only exactly. Returns field key to column index.
 */
export function matchColumns(
  def: EntityDefinition,
  headers: readonly (string | null)[],
  label: (key: string, form: "one" | "many") => string,
  visible: readonly SensitivityTag[] = [],
  exactOnly: readonly number[] = [],
): Record<string, number> {
  const onlyExact = new Set(exactOnly);
  const fields = importFields(def, visible);
  const names = new Map(fields.map((f) => [f.key, [fieldHeader(f, label), ...(f.aliases ?? [])].map(normHeader)]));
  const cols = headers.map((h) => (h === null ? null : normHeader(String(h))));
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const exact of [true, false]) {
    for (const f of fields) {
      if (out[f.key] !== undefined) continue;
      outer: for (const name of names.get(f.key)!) {
        for (let c = 0; c < cols.length; c++) {
          const h = cols[c];
          if (h === null || h === undefined || used.has(c) || !(exact ? h === name : !f.matchExact && !onlyExact.has(c) && h.startsWith(name))) continue;
          out[f.key] = c;
          used.add(c);
          break outer;
        }
      }
    }
  }
  return out;
}

/** A field's header: its label, with domain words from the label helper. */
export function fieldHeader(field: FieldDef, label: (key: string, form: "one" | "many") => string): string {
  return withLabels(field.label, label);
}

/** One line of template guidance for a field: required or optional, what it holds, its unit, allowed values and help. */
export function fieldGuidance(field: FieldDef, ctx: DefinitionContext = {}): string {
  const label = ctx.label ?? defaultLabel;
  const kind: Record<FieldType, string> = {
    text: "Text",
    integer: "Whole number",
    quantity: "Number, up to 4 decimals",
    money: "Amount, up to 2 decimals",
    date: "Date",
    boolean: "Yes or no",
    enum: "One of",
    enum_list: "One or more, comma-separated, of",
  };
  const parts = [field.required ? "Required" : "Optional", kind[field.type]];
  const allowed = allowedValues(field, ctx);
  if (allowed?.length) parts[1] += `: ${allowed.map((a) => valueLabel(field, a, label)).join(", ")}`;
  else if (allowed) parts[1] = "Leave empty: this project has no values to choose from";
  const unit = field.unit;
  if (unit === "metre") parts.push("in metres");
  else if (unit === "day") parts.push("in days");
  else if (unit === "percent") parts.push("in percent");
  if (field.help) parts.push(withLabels(field.help, label));
  return parts.join(". ").replace(/\.\./g, ".") + ".";
}

// ---------- Row validation ----------

const defaultLabel = (key: string, form: "one" | "many") => resolveLabel(key, {}, form);

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** A decimal from a cell: a number read from Excel is rounded to the scale; typed text must not have more decimals. */
function decimalCell(v: unknown, scale: number): string | { error: string } {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { error: "is not a number" };
    return decimal.norm(v.toFixed(scale));
  }
  const t = String(v).trim().replace(/,/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return { error: "is not a number" };
  const frac = t.split(".")[1] ?? "";
  if (frac.replace(/0+$/, "").length > scale) return { error: scale ? `has more than ${scale} decimals` : "is not a whole number" };
  return decimal.norm(t);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * A date cell as YYYY-MM-DD, or null when it cannot be read. Accepts real dates, Excel serial numbers, ISO text (with
 * a time, as MS Project writes), month names ("10 Nov 2026", "Nov 10, 2026"), a leading weekday ("Thu 01-10-26") and
 * numeric text read day first (21-10-2026, as Indian programmes write) or month first by the date order.
 */
export function parseDateCell(v: unknown, order: DateOrder = "day_first"): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    // Excel serial date (days since 1899-12-30), only in a plausible range (1954 to 2119).
    if (!Number.isFinite(v) || v < 20_000 || v > 80_000) return null;
    return new Date(Math.round((v - 25_569) * 86_400_000)).toISOString().slice(0, 10);
  }
  const t = String(v)
    .trim()
    .replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6},?\s+(?=\d)/i, "");
  const valid = (y: number, m: number, d: number) => {
    const year = y < 100 ? 2000 + y : y;
    const date = new Date(Date.UTC(year, m - 1, d));
    return date.getUTCFullYear() === year && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (m) return order === "month_first" ? valid(Number(m[3]), Number(m[1]), Number(m[2])) : valid(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[\s-]+([a-z]{3,9})[\s-,]+(\d{2}|\d{4})$/i.exec(t);
  if (m) {
    const month = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase());
    return month < 0 ? null : valid(Number(m[3]), month + 1, Number(m[1]));
  }
  m = /^([a-z]{3,9})[\s-]+(\d{1,2}),?[\s-]+(\d{2}|\d{4})$/i.exec(t);
  if (m) {
    const month = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    return month < 0 ? null : valid(Number(m[3]), month + 1, Number(m[2]));
  }
  return null;
}

function dateCell(v: unknown, order: DateOrder = "day_first"): string | { error: string } {
  const d = parseDateCell(v, order);
  if (d) return d;
  return { error: `"${String(v).trim()}" is not a date. Use a date like ${order === "month_first" ? "10-21-2026" : "21-10-2026"}.` };
}

/** An allowed value given as its key or its label, case-insensitively. */
function enumCell(v: string, allowed: string[] | null, label: (key: string) => string): string | { error: string } {
  if (!allowed) return v;
  const t = v.trim().toLowerCase();
  const hit = allowed.find((a) => a.toLowerCase() === t || label(a).toLowerCase() === t);
  if (hit) return hit;
  if (!allowed.length) return { error: `"${v.trim()}" is not allowed: this project has no values to choose from, so leave it empty` };
  return { error: `must be one of ${allowed.map(label).join(", ")}, not "${v.trim()}"` };
}

function fieldSchema(field: FieldDef, ctx: DefinitionContext): z.ZodType<unknown> {
  const allowed = allowedValues(field, ctx);
  const v = field.validation ?? {};
  const enumLabel = (k: string) => valueLabel(field, k, ctx.label ?? defaultLabel);
  return z.unknown().transform((raw, issue) => {
    if (blank(raw)) {
      if (field.required) issue.addIssue({ code: "custom", message: "is required" });
      return null;
    }
    const fail = (message: string) => {
      issue.addIssue({ code: "custom", message });
      return z.NEVER;
    };
    switch (field.type) {
      case "text": {
        const t = String(raw).trim();
        if (v.maxLength !== undefined && t.length > v.maxLength) return fail(`is longer than ${v.maxLength} characters`);
        if (v.pattern && !new RegExp(v.pattern.regex).test(t)) return fail(v.pattern.message);
        return t;
      }
      case "integer":
      case "quantity":
      case "money": {
        const d = decimalCell(raw, FIELD_SCALE[field.type]!);
        if (typeof d !== "string") return fail(d.error);
        if (v.positive && decimal.cmp(d, "0") <= 0) return fail("must be more than zero");
        if (v.min !== undefined && decimal.cmp(d, String(v.min)) < 0) return fail(`must be at least ${v.min}`);
        if (v.max !== undefined && decimal.cmp(d, String(v.max)) > 0) return fail(`must be at most ${v.max}`);
        return field.type === "integer" ? Number(d) : d;
      }
      case "date": {
        const d = dateCell(raw, ctx.dateOrder);
        return typeof d === "string" ? d : fail(d.error);
      }
      case "boolean": {
        if (typeof raw === "boolean") return raw;
        const t = String(raw).trim().toLowerCase();
        if (["yes", "y", "true", "1"].includes(t)) return true;
        if (["no", "n", "false", "0"].includes(t)) return false;
        return fail("must be yes or no");
      }
      case "enum": {
        const e = enumCell(String(raw), allowed, enumLabel);
        return typeof e === "string" ? e : fail(e.error);
      }
      case "enum_list": {
        const items = (Array.isArray(raw) ? raw.map(String) : String(raw).split(/[,;]/)).map((s) => s.trim()).filter(Boolean);
        const keys: string[] = [];
        for (const i of items) {
          const e = enumCell(i, allowed, enumLabel);
          if (typeof e !== "string") return fail(e.error);
          if (!keys.includes(e)) keys.push(e);
        }
        if (field.required && !keys.length) return fail("is required");
        return keys;
      }
    }
  });
}

/**
 * A zod schema for one import row (domain model 20.2): the input fields the role sees, each parsed from a cell value
 * (text, Excel number or date) to its stored form, with per-field messages. Hidden and system fields are dropped.
 */
export function rowSchema(def: EntityDefinition, ctx: DefinitionContext & { visible?: readonly SensitivityTag[] } = {}) {
  // Without visibility given, no tagged field is read: callers pass the role's tags.
  const fields = importFields(def, ctx.visible ?? []);
  const empty = Object.fromEntries(fields.map((f) => [f.key, null]));
  // A missing cell is an empty one.
  return z.preprocess((row) => (row && typeof row === "object" ? { ...empty, ...row } : row), z.object(Object.fromEntries(fields.map((f) => [f.key, fieldSchema(f, ctx)]))).strip());
}

export interface RowIssue {
  field: string;
  message: string;
}

/** Validates one row against a definition. Messages read "{header} {problem}", for example "Quantity is not a number". */
export function validateRow(
  def: EntityDefinition,
  row: Readonly<Record<string, unknown>>,
  ctx: DefinitionContext & { visible?: readonly SensitivityTag[] } = {},
): { ok: true; value: Record<string, unknown> } | { ok: false; issues: RowIssue[] } {
  const res = rowSchema(def, ctx).safeParse(row);
  if (res.success) return { ok: true, value: res.data as Record<string, unknown> };
  const label = ctx.label ?? defaultLabel;
  return {
    ok: false,
    issues: res.error.issues.map((i) => {
      const key = String(i.path[0] ?? "");
      const f = fieldOf(def, key);
      return { field: key, message: `${f ? fieldHeader(f, label) : key} ${i.message}` };
    }),
  };
}

// ---------- Custom fields ----------

/**
 * Adds fields from a vertical pack or the tenant (domain model 20.1). They are input fields stored in the entity's
 * custom field storage under "custom.<key>", may not carry sensitivity tags (only core fields hold money), and come
 * after the core fields.
 */
export function withCustomFields(def: EntityDefinition, extra: readonly Omit<FieldDef, "source" | "custom" | "sensitivity" | "computed">[]): EntityDefinition {
  if (!extra.length) return def;
  if (!def.customFields) throw new Error(`${def.key} has no storage for custom fields`);
  const fields = extra.map((f): FieldDef => {
    if (!/^[a-z][a-z0-9_]*$/.test(f.key)) throw new Error(`Custom field key "${f.key}" must be lower case words joined by underscores`);
    return { ...f, key: `custom.${f.key}`, source: "input", custom: true };
  });
  return defineEntity({ ...def, fields: [...def.fields, ...fields] });
}
