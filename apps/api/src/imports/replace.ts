import { businessKeyOf, type EntityDefinition, type ImportChoice, type ImportReplace } from "@pmis/shared";
import { createHash } from "node:crypto";
import type { ExistingRecord } from "./adapter";

/**
 * What an import does with the records that are there already (ADR 0047): "override" removes them all for the file's;
 * "rebase" keeps them and follows the person's choice per difference.
 */

/** The choice for one record or row: the default, or the other one where it is named. */
export function chosen<C extends string, K>(choice: ImportChoice<C, K>, options: readonly [C, C], key: K): C {
  const other = options[0] === choice.default ? options[1] : options[0];
  return choice.except.includes(key) ? other : choice.default;
}

/** Names the set of records a comparison was made with, so a choice made about other records is refused. */
export function revisionOf(definition: EntityDefinition, existing: readonly ExistingRecord[]): string {
  const lines = existing.map((r) => `${r.id} ${businessKeyOf(definition, r.values)}`).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 32);
}

/** The records no row of the file is about. A row with errors still names its record. */
export function missingRecords(definition: EntityDefinition, existing: readonly ExistingRecord[], fileKeys: ReadonlySet<string>): ExistingRecord[] {
  return existing.filter((r) => !fileKeys.has(businessKeyOf(definition, r.values)));
}

/**
 * The missing records a rebase removes: the ones chosen, but never one in use, nor one above a missing record that
 * stays (a summary stays with what is under it). `parentField` holds the business key of the record above.
 */
export function recordsToRemove(
  definition: EntityDefinition,
  missing: readonly ExistingRecord[],
  replace: Extract<ImportReplace, { mode: "rebase" }>,
  inUse: ReadonlyMap<string, string>,
  parentField?: string,
): ExistingRecord[] {
  const except = new Set(replace.missing.except);
  const removes = (r: ExistingRecord) => !inUse.has(r.id) && (replace.missing.default === "remove") !== except.has(r.id);
  const kept = new Set(missing.filter((r) => !removes(r)).map((r) => r.id));
  if (parentField) {
    const byKey = new Map(missing.map((r) => [businessKeyOf(definition, r.values), r]));
    for (const start of missing.filter((r) => kept.has(r.id))) {
      let r: ExistingRecord | undefined = start;
      while (r) {
        const parent: unknown = r.values[parentField];
        r = parent === null || parent === undefined || parent === "" ? undefined : byKey.get(businessKeyOf(definition, { [definition.businessKey[0]!]: parent }));
        if (r && kept.has(r.id)) break;
        if (r) kept.add(r.id);
      }
    }
  }
  return missing.filter((r) => !kept.has(r.id));
}
