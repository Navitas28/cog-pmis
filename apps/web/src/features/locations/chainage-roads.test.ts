import { describe, expect, it } from "vitest";
import { roadsOf } from "./chainage-roads";

const node = (id: string, parentId: string | null, from: number | null, to: number | null) => ({ id, parentId, name: id, fromChainage: from === null ? null : String(from), toChainage: to === null ? null : String(to) });
const shape = (rows: ReturnType<typeof node>[]) => roadsOf(rows).map((r) => [r.name, r.from, r.to, r.rows.map((x) => x.id)]);

describe("roads of the chainage map", () => {
  it("gives top locations that use the same chainage a road each, with everything under them", () => {
    const rows = [node("Bero", null, 0, 3500), node("B1", "Bero", 0, 500), node("B1a", "B1", 0, 100), node("Sisai", null, 0, 8000), node("S1", "Sisai", 0, 500)];
    expect(shape(rows)).toEqual([
      ["Bero", 0, 3500, ["Bero", "B1", "B1a"]],
      ["Sisai", 0, 8000, ["Sisai", "S1"]],
    ]);
  });

  it("keeps one road where the top locations follow each other", () => {
    expect(shape([node("P1", null, 0, 5000), node("P1-1", "P1", 0, 2500), node("P2", null, 5000, 9000)])).toEqual([[null, 0, 9000, ["P1", "P1-1", "P2"]]]);
  });

  it("goes by the locations below where a top location has no chainage itself, and leaves out those without one", () => {
    const rows = [node("A", null, null, null), node("A1", "A", 0, 1000), node("B", null, null, null), node("B1", "B", 500, 1500), node("Empty", null, null, null)];
    expect(shape(rows)).toEqual([
      ["A", 0, 1000, ["A1"]],
      ["B", 500, 1500, ["B1"]],
    ]);
    expect(roadsOf([node("Empty", null, null, null)])).toEqual([]);
  });
});
