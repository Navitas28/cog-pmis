/**
 * The source fields of an activity (ADR 0025): the activity codes and UDFs of the schedule file it came from, as the
 * file readers write them (`{"codes":{...},"udfs":{...}}`, keys sorted). Shown on the import's check step and in the
 * schedule's activity detail, never as JSON.
 */
export interface SourceField {
  kind: "code" | "udf";
  name: string;
  value: string;
}

type Raw = { codes?: unknown; udfs?: unknown };
const isObject = (o: unknown): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o);

/** The codes, then the UDFs, each with its value as text; nothing for none or for text that is not source fields. */
export function sourceFieldList(v: unknown): SourceField[] {
  let raw: unknown = v;
  if (typeof v === "string") {
    if (!v.trim()) return [];
    try {
      raw = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!isObject(raw)) return [];
  const { codes, udfs } = raw as Raw;
  const list = (kind: SourceField["kind"], o: unknown): SourceField[] =>
    isObject(o)
      ? Object.entries(o).flatMap(([name, x]) => {
          if (x === null || x === undefined || x === "") return [];
          return [{ kind, name, value: typeof x === "boolean" ? (x ? "Yes" : "No") : String(x) }];
        })
      : [];
  return [...list("code", codes), ...list("udf", udfs)];
}

/** "Tower: A · Planned Quantity: 980", for a table cell. */
export const sourceFieldsLine = (v: unknown) =>
  sourceFieldList(v)
    .map((f) => `${f.name}: ${f.value}`)
    .join(" · ");
