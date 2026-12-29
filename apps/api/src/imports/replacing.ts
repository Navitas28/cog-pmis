import { ConflictException } from "@nestjs/common";
import { businessKeyOf, can, type ImportComparison, importFields, type ImportReplace, withLabels } from "@pmis/shared";
import { and, eq } from "drizzle-orm";
import { importBatchRows } from "../db/schema";
import type { DbOrTx, ExistingRecord, ImportAdapter, ImportScope } from "./adapter";
import { plannable, type ValidatedRow } from "./engine";
import { chosen, missingRecords, recordsToRemove, revisionOf } from "./replace";

/** The reading and refusing of an import that replaces what is there (ADR 0047); the rules themselves are in `replace.ts`. */

export const changedSince = (scope: ImportScope) =>
  `The ${withLabels(`{${scope.definition.labelKey}:many}`, scope.label).toLowerCase()} changed since the file was compared with them, so nothing was saved. Check the rows again.`;

/**
 * A checked batch against the records that are there now: which of them the file does not have, and which cannot be
 * removed. What the file changes and adds are the batch's own rows.
 */
export async function comparisonOf(db: DbOrTx, scope: ImportScope, adapter: ImportAdapter, batchId: string): Promise<ImportComparison> {
  const def = scope.definition;
  const existing = adapter.remove ? await adapter.load(scope, db) : [];
  const revision = revisionOf(def, existing);
  if (!existing.length || !can(scope.ctx.access, def.module, "edit")) return { asks: false, revision, existing: existing.length, inUse: { count: 0, reasons: [] }, missing: [] };
  const rows = await db
    .select({ action: importBatchRows.action, recordId: importBatchRows.recordId, values: importBatchRows.values })
    .from(importBatchRows)
    .where(and(eq(importBatchRows.batchId, batchId), eq(importBatchRows.tenantId, scope.ctx.tenantId)));
  const matched = new Set(rows.map((r) => r.recordId));
  const errorKeys = new Set(rows.filter((r) => r.action === "error").map((r) => businessKeyOf(def, r.values)));
  const missing = missingRecords(def, existing, errorKeys).filter((r) => !matched.has(r.id));
  const inUse = (await adapter.inUse?.(scope, db, existing.map((r) => r.id))) ?? new Map<string, string>();
  const idOf = new Map(missing.map((r) => [businessKeyOf(def, r.values), r.id]));
  const shown = importFields(def, scope.ctx.access.fields).filter((f) => !f.importHidden);
  const parentOf = (r: ExistingRecord) => {
    const parent = adapter.parentField ? r.values[adapter.parentField] : null;
    return parent ? (idOf.get(businessKeyOf(def, { [def.businessKey[0]!]: parent })) ?? null) : null;
  };
  return {
    asks: true,
    revision,
    existing: existing.length,
    inUse: { count: inUse.size, reasons: [...inUse.values()].slice(0, 3) },
    missing: missing
      .map((r) => ({
        id: r.id,
        parentId: parentOf(r),
        businessKey: def.businessKey.map((k) => String(r.values[k] ?? "")).join(" / "),
        values: Object.fromEntries(shown.map((f) => [f.key, r.values[f.key] ?? null])),
        inUse: inUse.get(r.id) ?? null,
      }))
      .sort((a, b) => a.businessKey.localeCompare(b.businessKey, "en", { numeric: true })),
  };
}

/**
 * The existing records a commit removes (ADR 0047), leaving out the new rows the person did not want. Refuses when
 * the records are not the ones that were compared, or when an override would remove one that is in use.
 */
export async function removalsOf(scope: ImportScope, adapter: ImportAdapter, all: ExistingRecord[], validated: ValidatedRow[], replace: ImportReplace, db: DbOrTx): Promise<ExistingRecord[]> {
  const def = scope.definition;
  const many = withLabels(`{${def.labelKey}:many}`, scope.label).toLowerCase();
  if (revisionOf(def, all) !== replace.revision) throw new ConflictException(changedSince(scope));
  const inUse = (await adapter.inUse?.(scope, db, all.map((r) => r.id))) ?? new Map<string, string>();
  if (replace.mode === "override") {
    const [reason] = inUse.values();
    if (reason) throw new ConflictException(`The existing ${many} cannot be replaced: ${reason} Nothing was saved.`);
    return all;
  }
  const keyOf = (v: ValidatedRow) => businessKeyOf(def, v.row ?? v.cells);
  const saved = new Set(all.map((r) => businessKeyOf(def, r.values)));
  for (const v of validated) {
    if (plannable(v) && !saved.has(keyOf(v)) && chosen(replace.added, ["add", "skip"], v.rowNumber) === "skip") v.ignored = "Left out of this import.";
  }
  const missing = missingRecords(def, all, new Set(validated.filter((v) => v.row || v.issues.length).map(keyOf)));
  return recordsToRemove(def, missing, replace, inUse, adapter.parentField);
}
