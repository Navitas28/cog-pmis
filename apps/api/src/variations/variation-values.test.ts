import { describe, expect, it } from "vitest";
import { applyLine, applyLines, contractValues, decimal } from "./variation-values";

describe("variation lines", () => {
  const slab = { quantity: "100", rate: "1000", status: "confirmed" };

  it("a quantity change adds to the current quantity, valued at the current rate", () => {
    expect(applyLine(slab, { kind: "quantity", quantityChange: "20", rate: null })).toEqual({ item: { quantity: "120", rate: "1000", status: "confirmed" }, value: "20000" });
    expect(applyLine(slab, { kind: "quantity", quantityChange: "-30", rate: null }).value).toBe("-30000");
  });

  it("a rate change is valued over the current quantity", () => {
    expect(applyLine(slab, { kind: "rate", quantityChange: null, rate: "1100" })).toEqual({ item: { quantity: "100", rate: "1100", status: "confirmed" }, value: "10000" });
  });

  it("a new item is valued at its quantity and rate and becomes confirmed", () => {
    expect(applyLine(null, { kind: "new_item", quantityChange: "50", rate: "200" })).toEqual({ item: { quantity: "50", rate: "200", status: "confirmed" }, value: "10000" });
  });

  it("a cancellation takes the item's whole value off and leaves it Cancelled with no quantity", () => {
    expect(applyLine(slab, { kind: "cancel", quantityChange: null, rate: null })).toEqual({ item: { quantity: "0", rate: "1000", status: "cancelled" }, value: "-100000" });
  });

  it("lines on one item apply in order, so the values add up to the revised value exactly", () => {
    // 100 @ 1,000 = 100,000. +20 at 1,000, then 1,100 over 120: 120 @ 1,100 = 132,000.
    const r = applyLines(slab, [
      { kind: "quantity", quantityChange: "20", rate: null },
      { kind: "rate", quantityChange: null, rate: "1100" },
    ]);
    expect(r.item).toEqual({ quantity: "120", rate: "1100", status: "confirmed" });
    expect(r.values).toEqual(["20000", "12000"]);
  });

  it("works in exact decimals, never floating point", () => {
    expect(applyLine({ quantity: "0.1", rate: "0.2", status: "confirmed" }, { kind: "quantity", quantityChange: "0.2", rate: null })).toEqual({
      item: { quantity: "0.3", rate: "0.2", status: "confirmed" },
      value: "0.04",
    });
    expect(applyLine({ quantity: "1234567.1234", rate: "98765.43", status: "confirmed" }, { kind: "quantity", quantityChange: "0.3333", rate: null }).value).toBe("32918.517819");
  });

  it("refuses a quantity below zero, and any change to a cancelled item", () => {
    expect(() => applyLine(slab, { kind: "quantity", quantityChange: "-100.5", rate: null })).toThrow(/below zero/);
    expect(() => applyLine({ ...slab, status: "cancelled" }, { kind: "quantity", quantityChange: "1", rate: null })).toThrow(/cancelled/);
    expect(() => applyLine(null, { kind: "new_item", quantityChange: "5", rate: null })).toThrow(/rate/);
    expect(() => applyLine(slab, { kind: "rate", quantityChange: null, rate: null })).toThrow(/rate/);
  });
});

describe("contract values", () => {
  it("revised is original plus approved; pending and rejected are reported beside it", () => {
    expect(
      contractValues({
        original: "1000000",
        lines: [
          { variationStatus: "approved", lineStatus: "approved", value: "20000" },
          { variationStatus: "partly_approved", lineStatus: "approved", value: "-5000.5" },
          { variationStatus: "partly_approved", lineStatus: "rejected", value: "7000" },
          { variationStatus: "submitted", lineStatus: "proposed", value: "300" },
          // Marked rejected by the approver, but not decided yet: neither pending nor rejected.
          { variationStatus: "submitted", lineStatus: "rejected", value: "600" },
          { variationStatus: "rejected", lineStatus: "rejected", value: "40000" },
          { variationStatus: "draft", lineStatus: "proposed", value: "99999" },
        ],
      }),
    ).toEqual({ original: "1000000", approved: "14999.5", pending: "300", rejected: "47000", revised: "1014999.5" });
  });
});

describe("decimal", () => {
  it("adds and compares decimal strings exactly", () => {
    expect(decimal.add("0.1", "0.2")).toBe("0.3");
    expect(decimal.sub("1", "1.0001")).toBe("-0.0001");
    expect(decimal.abs("-12.5")).toBe("12.5");
    expect(decimal.cmp("2.50", "2.5")).toBe(0);
    expect(decimal.cmp("-3", "2")).toBe(-1);
  });
});
