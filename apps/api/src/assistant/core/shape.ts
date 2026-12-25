import { decimal } from "@pmis/shared";
import { z } from "zod";
import type { OpResult, Row } from "./pack";

/**
 * What a plan may do with the rows of any operation: filter, group, total, sort and cut. It is what lets a question
 * nobody thought of be answered from an existing read, with the counting done here and not by the model.
 */
const condition = z.strictObject({
  column: z.string(),
  op: z.enum(["eq", "ne", "lt", "lte", "gt", "gte", "contains", "empty", "not_empty"]),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  /** Compares with another column of the same row instead of a value. */
  than: z.string().optional(),
});
export const shapeFields = {
  where: z.array(condition).min(1).max(6).optional(),
  group_by: z.array(z.string()).min(1).max(2).optional(),
  sum: z.array(z.string()).min(1).max(4).optional(),
  sort: z.strictObject({ column: z.string(), desc: z.boolean().default(false) }).optional(),
  top: z.number().int().min(1).max(500).optional(),
};
export type Shape = z.output<z.ZodObject<typeof shapeFields>>;

export const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/**
 * Whether a text mentions every word searched for, in any order. A number or a single letter belongs to the word
 * before it, so "Block A, level 5" finds neither "Block B" nor "Level 50".
 */
export function mentions(text: string, search: string): boolean {
  const terms: string[] = [];
  for (const w of plain(search).split(" ")) {
    if (terms.length && /^(\d+|[a-z])$/.test(w)) terms.push(`${terms.pop()!} ${w}`);
    else terms.push(w);
  }
  const all = ` ${plain(text)} `;
  return terms.every((t) => all.includes(/(\d|\b[a-z])$/.test(t) ? ` ${t} ` : ` ${t.length > 3 ? t.replace(/([^s])s$/, "$1") : t}`));
}

/** Columns a shape names that the rows do not have. After grouping only the groups, the count and the sums are left. */
export function unknownColumns(shape: Shape, columns: string[]): string[] {
  const read = [...(shape.where ?? []).flatMap((w) => [w.column, w.than]), ...(shape.group_by ?? []), ...(shape.sum ?? [])];
  const sorted = shape.group_by ? [...shape.group_by, ...(shape.sum ?? []), "count"] : columns;
  return [...read.filter((c) => c !== undefined && !columns.includes(c)), ...(shape.sort && !sorted.includes(shape.sort.column) ? [shape.sort.column] : [])] as string[];
}

type Value = Row[string] | undefined;
const missing = (v: Value) => v === null || v === undefined || v === "";
/** Numbers by size, anything else (dates included) as text. */
function compare(a: Value, b: Value): number {
  const [x, y] = [Number(a), Number(b)];
  if (!missing(a) && !missing(b) && Number.isFinite(x) && Number.isFinite(y)) return x - y;
  return String(a).toLowerCase().localeCompare(String(b).toLowerCase());
}

function holds(row: Row, { column, op, value, than }: z.output<typeof condition>): boolean {
  const a = row[column];
  if (op === "empty" || op === "not_empty") return missing(a) === (op === "empty");
  const b = than === undefined ? value : row[than];
  // What is not recorded or not visible is neither more nor less than anything.
  if (missing(a) || missing(b)) return false;
  if (op === "contains") return mentions(String(a), String(b));
  const c = compare(a, b);
  return { eq: c === 0, ne: c !== 0, lt: c < 0, lte: c <= 0, gt: c > 0, gte: c >= 0 }[op];
}

/** An exact sum of the numbers in a column, and how many rows had none: they are not zero. */
function sums(rows: Row[], columns: string[]) {
  return Object.fromEntries(
    columns.map((c) => {
      const numbers = rows.map((r) => r[c]).filter((v): v is number => typeof v === "number");
      return [c, { total: numbers.length ? Number(decimal.sum(numbers.map((n) => n.toFixed(4)))) : null, rows_without_value: rows.length - numbers.length }];
    }),
  );
}

export function applyShape(r: OpResult, shape: Shape): OpResult {
  let rows = shape.where ? r.rows.filter((row) => shape.where!.every((w) => holds(row, w))) : [...r.rows];
  const matched = rows.length;
  const totals = shape.sum && sums(rows, shape.sum);
  let columns = r.columns;
  if (shape.group_by) {
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const key = JSON.stringify(shape.group_by.map((c) => row[c] ?? null));
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    rows = [...groups.values()].map((g) => ({
      ...Object.fromEntries(shape.group_by!.map((c) => [c, g[0]![c] ?? null])),
      count: g.length,
      ...Object.fromEntries(Object.entries(sums(g, shape.sum ?? [])).map(([c, s]) => [c, s.total])),
    }));
    const kept = [...shape.group_by, ...(shape.sum ?? [])];
    columns = { ...Object.fromEntries(kept.map((c) => [c, r.columns[c] ?? c])), count: "Count" };
  }
  const { sort } = shape;
  if (sort) {
    // Rows without the value come last either way.
    rows.sort((x, y) => {
      const [a, b] = [x[sort.column], y[sort.column]];
      if (missing(a) || missing(b)) return Number(missing(a)) - Number(missing(b));
      return sort.desc ? compare(b, a) : compare(a, b);
    });
  }
  if (shape.top) rows = rows.slice(0, shape.top);
  return {
    ...r,
    rows,
    columns,
    // The facts of the operation were worked out before the filter, so they are marked as such.
    facts: { rows_matched: matched, ...(totals ? { sums: totals } : {}), before_filter: r.facts },
    photos: r.photos && rows.flatMap((row) => r.photos![r.rows.indexOf(row)] ?? []),
  };
}
