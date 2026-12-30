import { ENTITY_DEFINITIONS, type EntityKey, type FieldDef, type ImportAction, type ImportBatchView, type ImportStatus, valueLabel } from "@pmis/shared";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";

/** Follows a batch being saved in the background until it is no longer running; `seen` gets every state read. */
export async function followImport(batch: ImportBatchView, seen?: (v: ImportBatchView) => void): Promise<ImportBatchView> {
  let v = batch;
  while (isRunning(v.status)) {
    await new Promise((r) => setTimeout(r, 1500));
    v = await api.get<ImportBatchView>(`/imports/batches/${v.id}`);
    seen?.(v);
  }
  return v;
}

/** Where an entity's import starts, its template downloads and its log lives, for a project or the whole company. */
export function importPaths(entity: EntityKey, projectId: string | null) {
  const templates: Partial<Record<EntityKey, string>> = { boq_item: "boq", allocation: "allocations", activity: "activities", location_node: "locations" };
  return {
    upload: projectId ? `/projects/${projectId}/imports/${entity}` : `/imports/${entity}`,
    template: projectId ? `/projects/${projectId}/${templates[entity]}/template` : `/${ENTITY_DEFINITIONS[entity].fileName}/template`,
  };
}

/** The import log of a project, or of the company's own records. */
export const importLogPath = (projectId: string | null) => (projectId ? `/projects/${projectId}/imports` : "/imports");

/** Column letter of a 0-based column (0 is A). */
export function colLetter(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** A batch row's value as people read it: allowed values by their label, lists joined, dates as dates (as the file wrote them on error rows). */
export function cellText(entity: EntityKey, key: string, value: unknown, L: (key: string, form?: "one" | "many") => string): string {
  if (value === null || value === undefined) return "";
  const field: FieldDef | undefined = ENTITY_DEFINITIONS[entity].fields.find((f) => f.key === key);
  const one = (v: unknown) => (field && (field.type === "enum" || field.type === "enum_list") && typeof v === "string" ? valueLabel(field, v, (k) => L(k)) : String(v));
  if (Array.isArray(value)) return value.map(one).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field?.type === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
  return one(value);
}

export const ACTION_LABEL: Record<ImportAction, string> = { create: "New", update: "Update", skip: "No change", error: "Error" };
export const ACTION_TONE: Record<ImportAction, "brand" | "ok" | "neutral" | "bad"> = { create: "brand", update: "ok", skip: "neutral", error: "bad" };

export const STATUS_LABEL: Record<ImportStatus, string> = {
  uploaded: "Not checked",
  validating: "Checking",
  validated: "Checked, not imported",
  committing: "Importing",
  committed: "Imported",
  reverted: "Reverted",
  failed: "Check failed",
};
export const STATUS_TONE: Record<ImportStatus, "brand" | "ok" | "neutral" | "bad" | "warn"> = {
  uploaded: "neutral",
  validating: "brand",
  validated: "warn",
  committing: "brand",
  committed: "ok",
  reverted: "neutral",
  failed: "bad",
};

/** A background step is running: the screen polls the batch. */
export const isRunning = (s: ImportStatus) => s === "validating" || s === "committing";

/** A batch's status badge: a file still being read in the background, or one that could not be read, says so. */
export function batchStatus(b: Pick<ImportBatchView, "status" | "reading" | "sheet">): { label: string; tone: (typeof STATUS_TONE)[ImportStatus] } {
  if (b.reading) return { label: "Reading file", tone: "brand" };
  if (b.status === "failed" && b.sheet === null) return { label: "Not read", tone: "bad" };
  return { label: STATUS_LABEL[b.status], tone: STATUS_TONE[b.status] };
}
