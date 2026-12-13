import { describe, expect, it } from "vitest";
import { itemPosition } from "./item-position";

describe("item position", () => {
  // 2 Concrete > 2.1 Slabs (100 m3 at 1,000) and 2.2 Columns (50 m3 at 2,000).
  const items = [
    { id: "2", parentId: null, quantity: null, rate: null },
    { id: "2.1", parentId: "2", quantity: 100, rate: 1000 },
    { id: "2.2", parentId: "2", quantity: 50, rate: 2000 },
  ];
  const allocations = [
    // Slabs: 40 m3 on floor 1 (site 40 done, AI sees 75%), 40 m3 on floor 2 (10 done, no AI). 20 m3 not placed.
    { id: "a1", boqItemId: "2.1", quantity: 40, planned: 40, reported: 40, aiPercent: 75 },
    { id: "a2", boqItemId: "2.1", quantity: 40, planned: 20, reported: 10, aiPercent: null },
    // Columns: all 50 m3 on floor 1, 25 done, AI agrees.
    { id: "a3", boqItemId: "2.2", quantity: 50, planned: 30, reported: 25, aiPercent: 50 },
  ];
  const r = itemPosition(items, allocations);
  const item = (id: string) => r.items.find((i) => i.id === id)!;

  it("lines up scope and work quantities per leaf item", () => {
    expect(item("2.1")).toMatchObject({
      originalQuantity: 100,
      currentQuantity: 100,
      allocatedQuantity: 80,
      unallocatedQuantity: 20,
      plannedQuantity: 60,
      reportedQuantity: 50,
      plannedPercent: 60,
      reportedPercent: 50,
    });
  });

  it("gives the AI estimate only over allocations the AI has looked at", () => {
    // AI looked at a1 only: 30 of 40 m3, while the site reports 40 of 40.
    expect(item("2.1")).toMatchObject({ aiQuantity: 30, aiCoveredQuantity: 40, aiPercent: 75, aiVariance: 25 });
    expect(r.allocations.find((a) => a.id === "a1")).toMatchObject({ aiQuantity: 30, aiPercent: 75, reportedPercent: 100, aiVariance: 25 });
    expect(r.allocations.find((a) => a.id === "a2")).toMatchObject({ aiQuantity: null, aiPercent: null, aiVariance: null });
  });

  it("rolls parents up by value, since quantities in different units cannot be added", () => {
    // Value 100,000 + 100,000. Reported 50,000 + 50,000. Planned 60,000 + 60,000.
    expect(item("2")).toMatchObject({
      originalQuantity: null,
      reportedQuantity: null,
      value: 200_000,
      reportedValue: 100_000,
      plannedValue: 120_000,
      reportedPercent: 50,
      plannedPercent: 60,
    });
    // AI over a1 (40,000) and a3 (100,000): sees 30,000 + 50,000 = 80,000 of 140,000; site reports 90,000.
    expect(item("2")).toMatchObject({ aiPercent: 57.1429, aiVariance: 7.1429 });
  });

  describe("with variations", () => {
    // 3.1 Plaster: original 100, approved variations +20 (current 120), and +30 more waiting on a submitted variation.
    // 3.2 Coping: a new item on that variation, not approved yet (current 0, pending 10).
    const v = itemPosition(
      [
        { id: "3.1", parentId: null, quantity: 120, rate: 10, originalQuantity: 100, pendingQuantity: 30 },
        { id: "3.2", parentId: null, quantity: 0, rate: null, originalQuantity: 0, pendingQuantity: 10 },
      ],
      [
        { id: "p1", boqItemId: "3.1", quantity: 120, planned: 0, reported: 60, aiPercent: null },
        { id: "c1", boqItemId: "3.2", quantity: 10, planned: 0, reported: 4, aiPercent: null },
      ],
    );
    const row = (id: string) => v.items.find((i) => i.id === id)!;

    it("shows original, approved variation, current and pending quantities side by side", () => {
      expect(row("3.1")).toMatchObject({ originalQuantity: 100, approvedVariationQuantity: 20, currentQuantity: 120, pendingQuantity: 30, aheadOfApproval: false });
    });

    it("flags work placed or reported beyond the current quantity as ahead of approval", () => {
      expect(row("3.2")).toMatchObject({ currentQuantity: 0, pendingQuantity: 10, allocatedQuantity: 10, aheadOfApproval: true, aheadQuantity: 10 });
    });
  });

  describe("with measurements and bills", () => {
    // 4.1 Brickwork at 500: b1 reported 40, measured 30, claimed 30, certified 25 (amount 12,500); b2 reported 10,
    // measured 8, nothing certified; b3 measured 5 after a correction while 6 was certified earlier.
    const m = itemPosition(
      [
        { id: "4", parentId: null, quantity: null, rate: null },
        { id: "4.1", parentId: "4", quantity: 100, rate: 500 },
      ],
      [
        { id: "b1", boqItemId: "4.1", quantity: 40, planned: 40, reported: 40, aiPercent: null, measured: 30, claimed: 30, certified: 25, certifiedAmount: 12_500 },
        { id: "b2", boqItemId: "4.1", quantity: 40, planned: 10, reported: 10, aiPercent: null, measured: 8, claimed: 0, certified: 0, certifiedAmount: 0 },
        { id: "b3", boqItemId: "4.1", quantity: 20, planned: 10, reported: 10, aiPercent: null, measured: 5, claimed: 6, certified: 6, certifiedAmount: 3_000 },
      ],
    );
    const row = (id: string) => m.allocations.find((a) => a.id === id)!;

    it("lines up reported, measured, claimed and certified quantities per allocation and item", () => {
      expect(row("b1")).toMatchObject({ reportedQuantity: 40, measuredQuantity: 30, claimedQuantity: 30, certifiedQuantity: 25, certifiedOverMeasured: false });
      expect(m.items.find((i) => i.id === "4.1")).toMatchObject({ measuredQuantity: 43, claimedQuantity: 36, certifiedQuantity: 31, certifiedValue: 15_500 });
      expect(m.items.find((i) => i.id === "4")).toMatchObject({ measuredQuantity: null, certifiedValue: 15_500 });
    });

    it("flags work certified beyond what is measured", () => {
      expect(row("b3")).toMatchObject({ certifiedOverMeasured: true });
      expect(m.items.find((i) => i.id === "4.1")).toMatchObject({ certifiedOverMeasured: true });
      expect(m.items.find((i) => i.id === "4")).toMatchObject({ certifiedOverMeasured: true });
    });
  });
});
