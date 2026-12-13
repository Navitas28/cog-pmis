import type { BoqPairingView } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { candidateRows, initialChoices, pairsToSave } from "./boq-pairing";

const view: BoqPairingView = {
  batchId: "b",
  file: [
    { key: "EXV-1", rowNumber: 4, code: "EXV-1", name: "General Excavation by mechanical means", parentKey: null, unit: null, quantity: null, rate: null },
    { key: "EXV-1.a", rowNumber: 5, code: "EXV-1.a", name: "Upto 1.5m depth", parentKey: "EXV-1", unit: "m3", quantity: "13300", rate: "78" },
    { key: "1.2", rowNumber: 6, code: "1.2", name: "Concrete", parentKey: null, unit: null, quantity: null, rate: null },
    { key: "CON-15.a", rowNumber: 9, code: "CON-15.a", name: "Bottom slab", parentKey: null, unit: "m3", quantity: "80", rate: "3463" },
  ],
  drafts: [
    { id: "d1", code: "1.1.1", name: "General Excavation", parentId: null, isLeaf: false },
    { id: "d2", code: "1.1.1.1", name: "upto 1.5 m depth", parentId: "d1", isLeaf: true },
    { id: "d3", code: "1.2", name: "Concrete", parentId: null, isLeaf: false },
    { id: "d4", code: "1.2.10.1", name: "Bottom slab", parentId: null, isLeaf: true },
    { id: "d5", code: "1.2.16.1", name: "Bottom slab", parentId: null, isLeaf: true },
  ],
  pairs: [
    { fileKey: "EXV-1", draftId: "d1", by: "manual", score: 1, reasons: ["Paired by hand"], confirmed: true },
    { fileKey: "1.2", draftId: "d3", by: "code", score: 1, reasons: ["Same code 1.2"], confirmed: false },
    { fileKey: "EXV-1.a", draftId: "d2", by: "name", score: 1, reasons: ["Names match: 4 of 4 words"], confirmed: false },
  ],
  ambiguous: [{ fileKey: "CON-15.a", draftIds: ["d4", "d5"], score: 0.85 }],
  unpairedFile: ["CON-15.a"],
  unpairedDrafts: ["d4", "d5"],
  counts: { code: 1, confirmed: 1, proposed: 1, unpairedFile: 1, unpairedDrafts: 2 },
};

describe("BOQ pairing step", () => {
  it("starts from the confirmed and proposed pairs; pairs by code are not choices", () => {
    expect(initialChoices(view)).toEqual({ d1: "EXV-1", d2: "EXV-1.a" });
  });

  it("offers a draft item the rows it tied on first, then the rows no other draft item has, never rows paired by code", () => {
    expect(candidateRows(view, "d4", { d1: "EXV-1", d2: "EXV-1.a" }).map((r) => r.key)).toEqual(["CON-15.a"]);
    expect(candidateRows(view, "d2", { d1: "EXV-1", d2: "EXV-1.a" }).map((r) => r.key)).toEqual(["EXV-1.a", "CON-15.a"]);
  });

  it("saves the chosen pairs, and names a row chosen for two draft items", () => {
    expect(pairsToSave(view, { d1: "EXV-1", d2: "", d4: "CON-15.a" })).toEqual({ pairs: [{ key: "EXV-1", recordId: "d1" }, { key: "CON-15.a", recordId: "d4" }], twice: [] });
    expect(pairsToSave(view, { d4: "CON-15.a", d5: "CON-15.a" }).twice).toEqual(["CON-15.a"]);
  });
});
