import { describe, expect, it } from "vitest";
import { chainageRuns } from "./chainage-runs";

const node = (nodeType: string) => (id: string, parentId: string | null, from: number | null, to: number | null = from) => ({ id, parentId, name: id, nodeType, fromChainage: from === null ? null : String(from), toChainage: to === null ? null : String(to) });
const pkg = node("package");
const stretch = node("stretch");
const segment = node("segment");
const structure = node("structure");
const shape = (rows: ReturnType<typeof pkg>[]) => chainageRuns(rows).map((r) => [r.name, r.from, r.to, r.rows.map((x) => x.id)]);

describe("runs of the chainage map", () => {
  it("gives top locations that use the same chainage a run each, with everything under them", () => {
    const rows = [pkg("Bero", null, 0, 3500), stretch("B1", "Bero", 0, 500), segment("B1a", "B1", 0, 100), pkg("Sisai", null, 0, 8000), stretch("S1", "Sisai", 0, 500)];
    expect(shape(rows)).toEqual([
      ["Bero", 0, 3500, ["Bero", "B1", "B1a"]],
      ["Sisai", 0, 8000, ["Sisai", "S1"]],
    ]);
  });

  it("keeps one run where the top locations follow each other", () => {
    expect(shape([pkg("P1", null, 0, 5000), stretch("P1-1", "P1", 0, 2500), pkg("P2", null, 5000, 9000)])).toEqual([[null, 0, 9000, ["P1", "P1-1", "P2"]]]);
  });

  it("goes by the locations below where a top location has no chainage itself, and leaves out those without one", () => {
    const rows = [pkg("A", null, null), stretch("A1", "A", 0, 1000), pkg("B", null, null), stretch("B1", "B", 500, 1500), pkg("Empty", null, null)];
    expect(shape(rows)).toEqual([
      ["A", 0, 1000, ["A1"]],
      ["B", 500, 1500, ["B1"]],
    ]);
    expect(chainageRuns([pkg("Empty", null, null)])).toEqual([]);
  });

  it("keeps one run where stretches interleave without overlapping", () => {
    const rows = [pkg("A", null, null), stretch("A1", "A", 0, 1000), stretch("A2", "A", 8000, 9000), pkg("B", null, null), stretch("B1", "B", 2000, 3000)];
    expect(shape(rows)).toEqual([[null, 0, 9000, ["A1", "A2", "B1"]]]);
  });

  it("keeps one run where a top location has only a structure inside another's range", () => {
    const rows = [pkg("P1", null, 0, 10000), pkg("P2", null, null), structure("Culvert", "P2", 3850)];
    expect(shape(rows)).toEqual([[null, 0, 10000, ["P1", "Culvert"]]]);
  });

  it("splits top locations with only a structure each when both are at the same chainage, not when they are apart", () => {
    const at = (b: number) => [pkg("A", null, null), structure("A1", "A", 3850), pkg("B", null, null), structure("B1", "B", b)];
    expect(shape(at(3850))).toEqual([
      ["A", 3850, 3850, ["A1"]],
      ["B", 3850, 3850, ["B1"]],
    ]);
    expect(shape(at(4000))).toEqual([[null, 3850, 4000, ["A1", "B1"]]]);
  });

  it("gives every top location its own run when only some of them overlap", () => {
    expect(shape([pkg("P1", null, 0, 5000), pkg("P2", null, 5000, 9000), pkg("Spur", null, 0, 1000)])).toEqual([
      ["P1", 0, 5000, ["P1"]],
      ["P2", 5000, 9000, ["P2"]],
      ["Spur", 0, 1000, ["Spur"]],
    ]);
  });
});
