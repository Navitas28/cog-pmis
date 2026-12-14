import type { BoqRow } from "@/lib/types";

/** Why the selected items cannot be deleted, with the first item that stops it. */
export type DeletionBlock = { reason: "not_draft" | "assigned"; code: string };

/**
 * What deleting the selected BOQ items does (domain model 10.2): each selected item goes with its sub-items, so only
 * the top-most selected items are sent. Only draft items may go, and none with quantities placed at locations (their
 * progress and activity links hang on those).
 */
export function draftDeletion(rows: readonly BoqRow[], selectedIds: readonly string[]): { roots: BoqRow[]; count: number; blocked: DeletionBlock | null } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const selected = new Set(selectedIds);
  const inSelection = (r: BoqRow): boolean => {
    for (let p = r.parentId; p; p = byId.get(p)?.parentId ?? null) if (selected.has(p)) return true;
    return false;
  };
  const roots = rows.filter((r) => selected.has(r.id) && !inSelection(r));
  const going = rows.filter((r) => selected.has(r.id) || inSelection(r));
  const notDraft = going.find((r) => r.status !== "draft");
  const assigned = going.find((r) => r.allocationCount > 0);
  const blocked: DeletionBlock | null = notDraft ? { reason: "not_draft", code: notDraft.code } : assigned ? { reason: "assigned", code: assigned.code } : null;
  return { roots, count: going.length, blocked };
}
