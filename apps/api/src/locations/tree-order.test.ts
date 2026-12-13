import { describe, expect, it } from "vitest";
import { inTreeOrder } from "./tree-order";

const node = (id: string, parentId: string | null) => ({ id, parentId });

describe("inTreeOrder", () => {
  it("puts each location right after its parent, before the next sibling of the parent", () => {
    // Sorted the way the query sorts: siblings in order, but levels mixed (an import numbers each level from 0).
    const rows = [node("building", "site"), node("site", null), node("ground", "building"), node("tower", "site"), node("first", "building")];
    expect(inTreeOrder(rows).map((r) => r.id)).toEqual(["site", "building", "ground", "first", "tower"]);
  });

  it("keeps the given order among siblings and keeps rows whose parent is missing, at the top", () => {
    const rows = [node("b", null), node("orphan", "gone"), node("a", null), node("a1", "a")];
    expect(inTreeOrder(rows).map((r) => r.id)).toEqual(["b", "orphan", "a", "a1"]);
  });
});
