import { describe, expect, it } from "vitest";
import { withLeafEdit, type MoneyRow } from "./rollup";

const leaf = (id: string, parentId: string, quantity: string, rate: string, extra: Partial<MoneyRow> = {}): MoneyRow => ({
  id,
  parentId,
  isLeaf: true,
  quantity,
  rate,
  budgetQuantity: null,
  budgetRate: null,
  allocatedQuantity: "0",
  doneQuantity: "0",
  amount: String(Number(quantity) * Number(rate)),
  budgetAmount: "0",
  doneAmount: "0",
  ...extra,
});
const group = (id: string, parentId: string | null, amount: string): MoneyRow => ({
  id,
  parentId,
  isLeaf: false,
  quantity: null,
  rate: null,
  budgetQuantity: null,
  budgetRate: null,
  allocatedQuantity: "0",
  doneQuantity: "0",
  amount,
  budgetAmount: "0",
  doneAmount: "0",
});

// 1 > (1.1 > a, b), 1.2; 2 > 2.1
const ROWS: MoneyRow[] = [
  group("1", null, "6400"),
  group("1.1", "1", "4400"),
  leaf("a", "1.1", "10", "200"),
  leaf("b", "1.1", "20", "120"),
  leaf("1.2", "1", "4", "500"),
  group("2", null, "1000"),
  leaf("2.1", "2", "1", "1000"),
];
const amount = (rows: MoneyRow[], id: string) => Number(rows.find((r) => r.id === id)!.amount);

describe("withLeafEdit", () => {
  it("recomputes the edited leaf and every ancestor, exactly", () => {
    const next = withLeafEdit(ROWS, "b", { quantity: "20.5", rate: "120.25" });
    // b: 20.5 x 120.25 = 2465.125; 1.1: 2000 + 2465.125; 1: that + 2000.
    expect(next.find((r) => r.id === "b")!.amount).toBe("2465.125");
    expect(next.find((r) => r.id === "1.1")!.amount).toBe("4465.125");
    expect(next.find((r) => r.id === "1")!.amount).toBe("6465.125");
    expect(amount(next, "2")).toBe(1000);
  });

  it("keeps rows outside the edited branch as they were, so the grid redraws only the branch", () => {
    const next = withLeafEdit(ROWS, "b", { quantity: "1" });
    expect(next.find((r) => r.id === "a")).toBe(ROWS[2]);
    expect(next.find((r) => r.id === "2")).toBe(ROWS[5]);
    expect(next.find((r) => r.id === "1")).not.toBe(ROWS[0]);
  });

  it("values the budget at the budget quantity, or the quantity when there is none", () => {
    const next = withLeafEdit(ROWS, "a", { budgetRate: "150" });
    expect(next.find((r) => r.id === "a")!.budgetAmount).toBe("1500");
    expect(next.find((r) => r.id === "1")!.budgetAmount).toBe("1500");
    const withBudgetQty = withLeafEdit(next, "a", { budgetQuantity: "12" });
    expect(withBudgetQty.find((r) => r.id === "1.1")!.budgetAmount).toBe("1800");
  });

  it("values done work at the new rate, up to what is assigned", () => {
    const rows = ROWS.map((r) => (r.id === "a" ? { ...r, allocatedQuantity: "8", doneQuantity: "9", doneAmount: "1600" } : r));
    const next = withLeafEdit(rows, "a", { rate: "210" });
    expect(next.find((r) => r.id === "a")!.doneAmount).toBe("1680");
    expect(next.find((r) => r.id === "1")!.doneAmount).toBe("1680");
  });

  it("treats a cleared quantity or rate as nothing", () => {
    const next = withLeafEdit(ROWS, "1.2", { rate: null });
    expect(amount(next, "1.2")).toBe(0);
    expect(amount(next, "1")).toBe(4400);
  });

  it("changes nothing for an unknown row or a parent", () => {
    expect(withLeafEdit(ROWS, "nope", { quantity: "1" })).toBe(ROWS);
    expect(withLeafEdit(ROWS, "1", { quantity: "1" })).toBe(ROWS);
  });
});
