import { type DataGap, resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { gapBlock, moneyIsPartial } from "./gap-logic";

const label = (key: string, form: "one" | "many") => resolveLabel(key, {}, form);

const noRate: DataGap = {
  rule: "boq_item_no_rate",
  severity: "blocking",
  areas: ["boq", "schedule", "bills", "cash", "position"],
  blocks: ["boq_submit", "bill_create", "bill_submit", "baseline_save"],
  count: 3,
  message: "3 BOQ items have no rate",
  fix: { path: "/boq", search: { missing: "rate" }, label: "Add rates" },
};
const noCustomer: DataGap = {
  rule: "contract_no_customer",
  severity: "blocking",
  areas: ["project", "bills", "cash"],
  blocks: ["bill_create", "bill_submit"],
  count: 1,
  message: "1 contract has no customer",
  fix: { path: "/settings", search: {}, label: "Set the customer" },
};
const noBaseline: DataGap = {
  rule: "no_baseline",
  severity: "warning",
  areas: ["schedule", "progress", "periods", "cash"],
  blocks: [],
  count: 1,
  message: "The project has no baseline",
  fix: { path: "/schedule", search: {}, label: "Save a baseline" },
};

describe("gapBlock", () => {
  it("is not blocked when no open gap blocks the action", () => {
    expect(gapBlock([noBaseline], "bill_create", label)).toEqual({ blocked: false, reason: null, gaps: [] });
    expect(gapBlock([noCustomer], "boq_submit", label)).toEqual({ blocked: false, reason: null, gaps: [] });
  });

  it("names every gap that blocks the action in one sentence", () => {
    const r = gapBlock([noRate, noCustomer, noBaseline], "bill_create", label);
    expect(r.blocked).toBe(true);
    expect(r.gaps.map((g) => g.rule)).toEqual(["boq_item_no_rate", "contract_no_customer"]);
    expect(r.reason).toBe("To create a running bill, first fix these: 3 BOQ items have no rate; 1 contract has no customer.");
  });
});

describe("moneyIsPartial", () => {
  const noQuantity: DataGap = { ...noRate, rule: "boq_item_no_quantity", message: "2 BOQ items have no quantity", count: 2 };
  const noUnit: DataGap = { ...noRate, rule: "boq_item_no_unit", message: "1 BOQ item has no unit", count: 1 };

  it("is partial while an item has no rate or no quantity", () => {
    expect(moneyIsPartial([noRate])).toBe(true);
    expect(moneyIsPartial([noBaseline, noQuantity])).toBe(true);
  });

  it("is complete when the open gaps do not change an amount", () => {
    expect(moneyIsPartial([])).toBe(false);
    expect(moneyIsPartial([noCustomer, noBaseline, noUnit])).toBe(false);
  });
});
