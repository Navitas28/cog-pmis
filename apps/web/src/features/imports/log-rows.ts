import type { ImportBatchView } from "@pmis/shared";

/** A row of the import log: a file imported on its own, or the steps of one project import (ADR 0026) under one row. */
export type LogRow = { kind: "batch"; batch: ImportBatchView } | { kind: "project_import"; parentImportId: string; batches: ImportBatchView[] };

/**
 * The import log's rows from its batches (newest first): the steps of a project import are nested under one row,
 * placed where its newest step is, the steps in the order they ran (locations, BOQ items, activities).
 */
export function logRows(batches: ImportBatchView[]): LogRow[] {
  const rows: LogRow[] = [];
  const groups = new Map<string, Extract<LogRow, { kind: "project_import" }>>();
  for (const b of batches) {
    if (!b.parentImportId) {
      rows.push({ kind: "batch", batch: b });
      continue;
    }
    let g = groups.get(b.parentImportId);
    if (!g) {
      g = { kind: "project_import", parentImportId: b.parentImportId, batches: [] };
      groups.set(b.parentImportId, g);
      rows.push(g);
    }
    g.batches.push(b);
  }
  for (const g of groups.values()) g.batches.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return rows;
}
