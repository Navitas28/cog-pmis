import { describe, expect, it } from "vitest";
import { pairBoqItems, type PairingRow } from "./boq-pairing";

/** A file row: keyed by its code. */
const f = (code: string, name: string, parent: string | null = null): PairingRow => ({ key: code, code, name, parentKey: parent });
/** A draft item: keyed by an id ("d-" and its code). */
const d = (code: string, name: string, parent: string | null = null): PairingRow => ({ key: `d-${code}`, code, name, parentKey: parent ? `d-${parent}` : null });

const pairsOf = (r: ReturnType<typeof pairBoqItems>) => r.pairs.map((p) => [p.fileKey, p.draftKey, p.by]);

describe("pairBoqItems", () => {
  it("pairs rows whose codes are the same, whatever their names", () => {
    const r = pairBoqItems({ file: [f("1.1", "Earthwork"), f("1.2", "Concrete")], drafts: [d("1.1", "Excavation"), d("1.2", "PCC")] });
    expect(pairsOf(r)).toEqual([
      ["1.1", "d-1.1", "code"],
      ["1.2", "d-1.2", "code"],
    ]);
    expect(r.pairs[0]).toMatchObject({ score: 1, reasons: ["Same code 1.1"] });
    expect(r.unpairedFile).toEqual([]);
    expect(r.unpairedDrafts).toEqual([]);
  });

  it("pairs renumbered items by name, and repeated sub-item names under the parents paired with each other", () => {
    const file = [
      f("EXV-000", "EXCAVATION"),
      f("EXV-1", "General Excavation by mechanical means (using JCB, Poclains etc.), in all kinds of soils", "EXV-000"),
      f("EXV-1.a", "Upto 1.5m depth", "EXV-1"),
      f("EXV-1.b", "1.5 m to 3.00 m", "EXV-1"),
      f("EXV-2", "General Excavation in Hard rock / boulders (more than 1/2 Cum in size)", "EXV-000"),
      f("EXV-2.a", "upto 1.5 m depth", "EXV-2"),
    ];
    const drafts = [
      d("1.1", "EXCAVATION"),
      d("1.1.1", "General Excavation", "1.1"),
      d("1.1.1.1", "upto 1.5 m depth", "1.1.1"),
      d("1.1.1.2", "1.5 m to 3.00 m", "1.1.1"),
      d("1.1.2", "General Excavation in hardrock", "1.1"),
      d("1.1.2.1", "upto 1.5 m depth", "1.1.2"),
    ];
    const r = pairBoqItems({ file, drafts });
    expect(pairsOf(r)).toEqual([
      ["EXV-000", "d-1.1", "name"],
      ["EXV-1", "d-1.1.1", "name"],
      ["EXV-2", "d-1.1.2", "name"],
      ["EXV-1.a", "d-1.1.1.1", "name"],
      ["EXV-1.b", "d-1.1.1.2", "name"],
      ["EXV-2.a", "d-1.1.2.1", "name"],
    ]);
    const sub = r.pairs.find((p) => p.fileKey === "EXV-1.a")!;
    expect(sub.score).toBe(1);
    expect(sub.reasons).toEqual(["Names match: 4 of 4 words", "Parents paired: EXV-1 with 1.1.1"]);
    expect(r.unpairedFile).toEqual([]);
    expect(r.unpairedDrafts).toEqual([]);
  });

  it("pairs names written another way: case, spacing, units stuck to numbers, trailing zeros, typos and words run together", () => {
    const r = pairBoqItems({
      file: [f("CON-20", "Tird floor slab"), f("CON-21", "Excavation in hard rock"), f("CON-22", "PCC 1:4:8 of 150mm thick"), f("CON-23", "Lintels at all levels")],
      drafts: [d("9.1", "Third Floor Slab"), d("9.2", "Excavation in hardrock"), d("9.3", "PCC 1:4:8 150 mm thk"), d("9.4", "Lintels in all levels")],
    });
    expect(pairsOf(r)).toEqual([
      ["CON-20", "d-9.1", "name"],
      ["CON-21", "d-9.2", "name"],
      ["CON-22", "d-9.3", "name"],
      ["CON-23", "d-9.4", "name"],
    ]);
    expect(r.pairs[0]!.reasons[0]).toBe("Names match: 2.9 of 3 words (tird ~ third)");
    expect(r.pairs[0]!.score).toBeLessThan(r.pairs[1]!.score);
  });

  it("leaves a row unpaired when two draft items are equally good, and says which", () => {
    const r = pairBoqItems({
      file: [f("A", "Walls")],
      drafts: [d("1", "Sump"), d("1.1", "Walls", "1"), d("2", "OH tank"), d("2.1", "Walls", "2")],
    });
    expect(r.pairs).toEqual([]);
    expect(r.ambiguous).toEqual([{ fileKey: "A", draftKeys: ["d-1.1", "d-2.1"], score: expect.any(Number) }]);
    expect(r.unpairedFile).toEqual(["A"]);
  });

  it("leaves a draft item unpaired when two file rows are equally good for it", () => {
    const r = pairBoqItems({ file: [f("A.1", "Bottom slab", "A"), f("A", "Tank"), f("B.1", "Bottom slab", "B"), f("B", "Sump")], drafts: [d("1", "Bottom slab")] });
    expect(r.pairs).toEqual([]);
    expect(r.ambiguous).toEqual([
      { fileKey: "A.1", draftKeys: ["d-1"], score: expect.any(Number) },
      { fileKey: "B.1", draftKeys: ["d-1"], score: expect.any(Number) },
    ]);
    expect(r.unpairedDrafts).toEqual(["d-1"]);
  });

  it("does not pair names that share too little, nor a draft group with a file row that has no sub-items", () => {
    const r = pairBoqItems({
      file: [f("X", "Waterproofing of terrace"), f("Y", "Masonry")],
      drafts: [d("1", "Terrace parapet plastering and painting"), d("2", "Masonry"), d("2.1", "Block work", "2")],
    });
    expect(r.pairs).toEqual([]);
    expect(r.unpairedFile).toEqual(["X", "Y"]);
  });

  it("keeps pairs people made, before codes and names, and pairs the rest around them", () => {
    const r = pairBoqItems({
      file: [f("A", "Footings"), f("B", "Raft"), f("1", "Plinth beam")],
      drafts: [d("1", "Footings and Raft"), d("2", "Raft footing"), d("3", "Raft")],
      pinned: [{ fileKey: "A", draftKey: "d-2" }],
    });
    expect(pairsOf(r)).toEqual([
      ["A", "d-2", "manual"],
      ["1", "d-1", "code"],
      ["B", "d-3", "name"],
    ]);
    expect(r.pairs[0]).toMatchObject({ score: 0.57, reasons: ["Names match: 0.9 of 1 word (footings ~ footing)", "Both at the top"] });
  });

  it("prefers the draft item whose whole name starts the long BOQ text over one whose words are scattered through it", () => {
    const r = pairBoqItems({
      file: [f("EXV-1", "General Excavation by mechanical means (using JCB, Poclains etc.), in all kinds of soils")],
      drafts: [d("1.1.3", "Excavation in all soils"), d("1.1.1", "General Excavation")],
    });
    expect(pairsOf(r)).toEqual([["EXV-1", "d-1.1.1", "name"]]);
    expect(r.pairs[0]!.reasons).toEqual(["Names match: 2 of 2 words, at the start", "Both at the top"]);
  });

  it("never proposes a pair across groups already paired with others: a formwork row does not pair with a concrete draft of the same name", () => {
    const r = pairBoqItems({
      file: [f("CON-000", "CONCRETE"), f("CON-15", "M20 GRADE CONCRETE", "CON-000"), f("CON-15.a", "Bottom slab", "CON-15"), f("FMW-000", "FORM WORK"), f("FW-4", "Sump tank, Storm water sump", "FMW-000"), f("FW-4.a", "Bottom slab", "FW-4")],
      drafts: [d("1.2", "CONCRETE"), d("1.2.10", "Sump tank, Storm water sump", "1.2"), d("1.2.10.1", "Bottom slab", "1.2.10")],
    });
    expect(pairsOf(r)).toEqual([
      ["CON-000", "d-1.2", "name"],
      ["CON-15.a", "d-1.2.10.1", "name"],
    ]);
    expect(r.unpairedFile).toEqual(["CON-15", "FMW-000", "FW-4", "FW-4.a"]);
  });

  it("reads dotted abbreviations as one word", () => {
    const r = pairBoqItems({ file: [f("CON-2", "Providing and laying P.C.C. 1:4:8 of specified thickness")], drafts: [d("1.2.1", "PCC 1:4:8")] });
    expect(r.pairs[0]!.reasons[0]).toBe("Names match: 2 of 2 words");
  });

  it("does not pair a one-word name found somewhere in a long text, unless the word is a number or starts the text", () => {
    const long = "Providing and laying PCC 1:2:4 of 100mm thick wherever specified below slabs";
    const r = pairBoqItems({ file: [f("CON-5", long), f("CON-7", "Slab")], drafts: [d("1.2.13", "Slabs"), d("1.2.1.4", "1:2:4")] });
    expect(pairsOf(r)).toEqual([
      ["CON-5", "d-1.2.1.4", "name"],
      ["CON-7", "d-1.2.13", "name"],
    ]);
    expect(pairBoqItems({ file: [f("CON-5", long)], drafts: [d("1.2.13", "Slabs")] }).pairs).toEqual([]);
    expect(pairBoqItems({ file: [f("CON-6", "Slabs at all levels")], drafts: [d("1.2.13", "Slabs")] }).pairs).toHaveLength(1);
  });
});
