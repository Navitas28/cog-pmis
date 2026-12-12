import { describe, expect, it } from "vitest";
import { treeView } from "./tree-rows";

/** 1 > (1.1 > 1.1.a, 1.1.b), 1.2; 2 > 2.1 */
const row = (id: string, parentId: string | null, isLeaf: boolean, name = id) => ({ id, parentId, isLeaf, name });
const ROWS = [
  row("1", null, false, "Earthwork"),
  row("1.1", "1", false, "Excavation"),
  row("1.1.a", "1.1", true, "Ordinary soil"),
  row("1.1.b", "1.1", true, "Hard rock"),
  row("1.2", "1", true, "Filling"),
  row("2", null, false, "Concrete"),
  row("2.1", "2", true, "PCC below footings"),
];
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const none = new Set<string>();

describe("treeView", () => {
  it("shows every row in tree order when nothing is collapsed", () => {
    expect(ids(treeView(ROWS, { collapsed: none }).rows)).toEqual(ids(ROWS));
  });

  it("hides every descendant of a collapsed row, at any depth", () => {
    expect(ids(treeView(ROWS, { collapsed: new Set(["1"]) }).rows)).toEqual(["1", "2", "2.1"]);
    expect(ids(treeView(ROWS, { collapsed: new Set(["1.1"]) }).rows)).toEqual(["1", "1.1", "1.2", "2", "2.1"]);
  });

  it("lists the rows that have children, for collapse all", () => {
    expect(treeView(ROWS, { collapsed: none }).groupIds).toEqual(["1", "1.1", "2"]);
    const all = new Set(treeView(ROWS, { collapsed: none }).groupIds);
    expect(ids(treeView(ROWS, { collapsed: all }).rows)).toEqual(["1", "2"]);
  });

  it("keeps the ancestors of matching rows when searching, and marks only the matches", () => {
    const v = treeView(ROWS, { collapsed: none, match: (r) => r.name.toLowerCase().includes("rock") });
    expect(ids(v.rows)).toEqual(["1", "1.1", "1.1.b"]);
    expect([...v.matches!]).toEqual(["1.1.b"]);
  });

  it("shows what is under a matching parent", () => {
    const v = treeView(ROWS, { collapsed: none, match: (r) => r.name === "Excavation" });
    expect(ids(v.rows)).toEqual(["1", "1.1", "1.1.a", "1.1.b"]);
  });

  it("applies collapse inside the search result", () => {
    const v = treeView(ROWS, { collapsed: new Set(["1.1"]), match: (r) => r.name === "Excavation" || r.name === "PCC below footings" });
    expect(ids(v.rows)).toEqual(["1", "1.1", "2", "2.1"]);
  });

  it("shows nothing when nothing matches", () => {
    const v = treeView(ROWS, { collapsed: none, match: () => false });
    expect(v.rows).toEqual([]);
    expect(v.matches!.size).toBe(0);
  });

  it("handles 10,000 rows quickly", () => {
    const big: ReturnType<typeof row>[] = [];
    for (let s = 0; s < 16; s++) {
      big.push(row(`${s}`, null, false));
      for (let i = 0; i < 24; i++) {
        big.push(row(`${s}.${i}`, `${s}`, false));
        for (let n = 0; n < 25; n++) big.push(row(`${s}.${i}.${n}`, `${s}.${i}`, true, `item ${n}`));
      }
    }
    expect(big).toHaveLength(10_000);
    const t = performance.now();
    const v = treeView(big, { collapsed: new Set(["3"]), match: (r) => r.name === "item 7" });
    expect(performance.now() - t).toBeLessThan(100);
    // 15 open sections with 24 groups and one match each, plus section 3 on its own, collapsed.
    expect(v.rows).toHaveLength(15 * (1 + 24 * 2) + 1);
  });
});
