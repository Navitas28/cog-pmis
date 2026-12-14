import { describe, expect, it } from "vitest";
import type { BoqRow } from "@/lib/types";
import { draftDeletion } from "./boq-delete";

const row = (id: string, parentId: string | null, over: Partial<BoqRow> = {}): BoqRow =>
  ({ id, parentId, code: id, name: `Item ${id}`, status: "draft", allocationCount: 0, isLeaf: true, depth: 0, ...over }) as BoqRow;

// 1 > 1.1, 1.2 > 1.2.1; 2 (confirmed); 3 > 3.1 (assigned to a location)
const rows = [
  row("1", null, { isLeaf: false }),
  row("1.1", "1"),
  row("1.2", "1", { isLeaf: false }),
  row("1.2.1", "1.2"),
  row("2", null, { status: "confirmed" }),
  row("3", null, { isLeaf: false }),
  row("3.1", "3", { allocationCount: 2 }),
];

describe("draftDeletion", () => {
  it("deletes the selected draft items with their sub-items, once each", () => {
    const d = draftDeletion(rows, ["1", "1.2.1"]);
    expect(d.roots.map((r) => r.id)).toEqual(["1"]);
    expect(d.count).toBe(4);
    expect(d.blocked).toBeNull();
  });

  it("refuses items past draft: they stay on the contract", () => {
    expect(draftDeletion(rows, ["1.1", "2"]).blocked).toEqual({ reason: "not_draft", code: "2" });
  });

  it("refuses items with quantities at locations, naming the item", () => {
    expect(draftDeletion(rows, ["3"]).blocked).toEqual({ reason: "assigned", code: "3.1" });
  });
});
