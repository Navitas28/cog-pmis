import { describe, expect, it } from "vitest";
import type { BoqRow } from "@/lib/types";
import { assignedState } from "./boq-assigned";

const row = (over: Partial<BoqRow>): BoqRow => ({ id: "1", code: "1.1.1.1", isLeaf: true, status: "draft", quantity: null, allocatedQuantity: "0", ...over }) as BoqRow;

describe("assignedState", () => {
  it("shows the share of the quantity placed at locations", () => {
    expect(assignedState(row({ quantity: "200", allocatedQuantity: "50" }))).toEqual({ kind: "share", percent: 25 });
  });

  it("caps the share at 100", () => {
    expect(assignedState(row({ quantity: "100", allocatedQuantity: "120" }))).toEqual({ kind: "share", percent: 100 });
  });

  it("asks for a quantity first on a leaf with none: an allocation places part of the quantity (ADR 0026)", () => {
    expect(assignedState(row({ quantity: null }))).toEqual({ kind: "needs_quantity" });
    expect(assignedState(row({ quantity: "0" }))).toEqual({ kind: "needs_quantity" });
  });

  it("shows nothing on a parent item: only leaves are placed", () => {
    expect(assignedState(row({ isLeaf: false, quantity: null }))).toBeNull();
    expect(assignedState(row({ isLeaf: false, quantity: "10" }))).toBeNull();
  });
});
