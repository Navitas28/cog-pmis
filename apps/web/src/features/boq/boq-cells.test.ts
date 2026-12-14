import { describe, expect, it } from "vitest";
import type { BoqRow } from "@/lib/types";
import { descriptionTip, emptyCellHint } from "./boq-cells";

/** Labels with the unit of measure called "UOM", as a company may call it. */
const L = (key: string) => (key === "measure_unit" ? "UOM" : key);
const row = (over: Partial<BoqRow>): BoqRow => ({ id: "1", code: "1.1.1", isLeaf: true, unit: null, quantity: null, rate: null, gaps: [], ...over }) as BoqRow;

describe("empty cell hint", () => {
  it("asks for the value in an empty editable leaf cell, the unit in the company's word for it", () => {
    expect(emptyCellHint("unit", row({}), { editable: true, fixRule: null, L })).toEqual({ placeholder: "Add UOM", highlight: false });
    expect(emptyCellHint("quantity", row({}), { editable: true, fixRule: null, L })).toEqual({ placeholder: "Add quantity", highlight: false });
    expect(emptyCellHint("rate", row({ unit: "cum", quantity: "10" }), { editable: true, fixRule: null, L })).toEqual({ placeholder: "Add rate", highlight: false });
  });

  it("asks for nothing once there is a value, on a parent, or when the cell cannot be edited", () => {
    expect(emptyCellHint("rate", row({ rate: "0" }), { editable: true, fixRule: null, L }).placeholder).toBeNull();
    expect(emptyCellHint("unit", row({ unit: "cum" }), { editable: true, fixRule: null, L }).placeholder).toBeNull();
    expect(emptyCellHint("rate", row({ isLeaf: false }), { editable: true, fixRule: null, L }).placeholder).toBeNull();
    expect(emptyCellHint("rate", row({}), { editable: false, fixRule: null, L }).placeholder).toBeNull();
    expect(emptyCellHint("unit", row({ unit: "" }), { editable: true, fixRule: null, L }).placeholder).toBe("Add UOM");
  });

  it("highlights the column a fix link asks for, on the rows the gap counts", () => {
    const noRate = row({ gaps: ["boq_item_no_rate"] });
    expect(emptyCellHint("rate", noRate, { editable: true, fixRule: "boq_item_no_rate", L }).highlight).toBe(true);
    // Other columns of that row, and the column under another fix link, stay as they are.
    expect(emptyCellHint("quantity", noRate, { editable: true, fixRule: "boq_item_no_rate", L }).highlight).toBe(false);
    expect(emptyCellHint("rate", noRate, { editable: true, fixRule: "boq_item_no_unit", L }).highlight).toBe(false);
    // A row the gap does not count is not highlighted.
    expect(emptyCellHint("rate", row({ rate: "120" }), { editable: true, fixRule: "boq_item_no_rate", L }).highlight).toBe(false);
  });
});

describe("description tip", () => {
  it("is the name alone, shown only when the cell cuts it off, when there is no description or it says nothing more", () => {
    expect(descriptionTip("EXCAVATION", null)).toEqual({ text: "EXCAVATION", always: false });
    expect(descriptionTip("Earthwork in excavation", "  ")).toEqual({ text: "Earthwork in excavation", always: false });
    expect(descriptionTip("Earthwork in excavation for foundations", "earthwork in excavation")).toEqual({ text: "Earthwork in excavation for foundations", always: false });
  });

  it("adds a description that says more, and is shown even when the name fits, as the grid shows no description", () => {
    expect(descriptionTip("PCC", "Plain cement concrete 1:4:8 below footings")).toEqual({ text: "PCC\nPlain cement concrete 1:4:8 below footings", always: true });
    // A description that starts with the name is shown once, not after the name again.
    expect(descriptionTip("PCC", "PCC 1:4:8 below footings")).toEqual({ text: "PCC 1:4:8 below footings", always: true });
  });
});
