import {
  ACTIVITY_DEFINITION,
  ALLOCATION_DEFINITION,
  BOQ_ITEM_DEFINITION,
  businessKeyOf,
  computeRow,
  ENTITY_DEFINITIONS,
  exportFields,
  fieldGuidance,
  fieldOf,
  getPack,
  importFields,
  LOCATION_NODE_DEFINITION,
  matchColumns,
  PARTY_DEFINITION,
  resolveLabel,
  SENSITIVE_FIELDS,
  SENSITIVITY_TAGS,
  validateRow,
  withCustomFields,
} from "@pmis/shared";
import { describe, expect, it } from "vitest";

const label = (key: string, form: "one" | "many" = "one") => resolveLabel(key, { vertical: "road" }, form);

describe("entity definitions (domain model 20.1, ADR 0021)", () => {
  it("are the source of the sensitivity tags of their response records", () => {
    expect(SENSITIVE_FIELDS.boq_item).toEqual({ rate: "contract_money", amount: "contract_money", budgetRate: "cost", budgetAmount: "cost", originalRate: "contract_money", doneAmount: "contract_money" });
    expect(SENSITIVE_FIELDS.allocation).toEqual({ rate: "contract_money", amount: "contract_money" });
    expect(SENSITIVE_FIELDS.activity).toEqual({ value: "contract_money" });
  });

  it("leave budget columns out of exports and templates for a role without cost", () => {
    const cols = (visible: ("contract_money" | "cost" | "margin")[]) => exportFields(BOQ_ITEM_DEFINITION, visible).map((f) => f.key);
    expect(cols(["contract_money", "cost", "margin"])).toEqual(["code", "name", "description", "category", "unit", "quantity", "rate", "amount", "budgetQuantity", "budgetRate", "budgetAmount", "allocatedQuantity", "doneQuantity", "status"]);
    expect(cols(["contract_money"])).toEqual(["code", "name", "description", "category", "unit", "quantity", "rate", "amount", "budgetQuantity", "allocatedQuantity", "doneQuantity", "status"]);
    expect(cols([])).toEqual(["code", "name", "description", "category", "unit", "quantity", "budgetQuantity", "allocatedQuantity", "doneQuantity", "status"]);
    expect(importFields(BOQ_ITEM_DEFINITION, ["contract_money"]).map((f) => f.key)).toEqual(["code", "name", "description", "category", "unit", "quantity", "rate", "budgetQuantity", "parentCode"]);
  });

  it("reads dates as real dates, Excel serial numbers or text, numeric text by the date order", () => {
    const read = (cell: unknown, dateOrder?: "day_first" | "month_first") => {
      const res = validateRow(ACTIVITY_DEFINITION, { wbs: "1", name: "Dig", plannedStart: cell }, { dateOrder });
      return res.ok ? res.value.plannedStart : res.issues[0]!.message;
    };
    expect(read("2026-10-21")).toBe("2026-10-21");
    expect(read(46316)).toBe("2026-10-21");
    expect(read("21-10-2026")).toBe("2026-10-21");
    expect(read("21/10/26")).toBe("2026-10-21");
    expect(read("10 Nov 2026")).toBe("2026-11-10");
    expect(read("Nov 10, 2026")).toBe("2026-11-10");
    expect(read("Thu 01-10-26")).toBe("2026-10-01");
    expect(read("2026-10-01T08:00:00")).toBe("2026-10-01");
    expect(read("10/21/2026", "month_first")).toBe("2026-10-21");
    expect(read("11/3/26", "month_first")).toBe("2026-11-03");
    expect(read("03/04/2026")).toBe("2026-04-03");
    expect(read("21/10/2026", "month_first")).toBe('Planned start "21/10/2026" is not a date. Use a date like 10-21-2026.');
    expect(read("31-02-2026")).toBe('Planned start "31-02-2026" is not a date. Use a date like 21-10-2026.');
    expect(read(5)).toBe('Planned start "5" is not a date. Use a date like 21-10-2026.');
  });

  it("validates an import row, turning Excel cells into stored values", () => {
    const all = { visible: SENSITIVITY_TAGS };
    const ok = validateRow(BOQ_ITEM_DEFINITION, { code: " 1.1 ", name: "Excavation", unit: "cum", quantity: 120.30000000000001, rate: "1,250.5", budgetRate: null, amount: 999 }, all);
    expect(ok).toEqual({ ok: true, value: { code: "1.1", name: "Excavation", description: null, category: null, unit: "cum", quantity: "120.3", rate: "1250.5", budgetQuantity: null, budgetRate: null, parentCode: null } });
    const bad = validateRow(BOQ_ITEM_DEFINITION, { code: "", name: "X", quantity: "ten", rate: "10.123" }, all);
    expect(bad).toEqual({
      ok: false,
      issues: [
        { field: "code", message: "Code is required" },
        { field: "quantity", message: "Quantity is not a number" },
        { field: "rate", message: "Rate has more than 2 decimals" },
      ],
    });
  });

  it("reads no tagged field unless the role's tags are given, and takes allowed values by their label", () => {
    const res = validateRow(BOQ_ITEM_DEFINITION, { code: "1", name: "X", rate: "5", budgetRate: "4" });
    expect(res.ok && Object.keys(res.value)).toEqual(["code", "name", "description", "category", "unit", "quantity", "budgetQuantity", "parentCode"]);
    expect(validateRow(ACTIVITY_DEFINITION, { wbs: "1", name: "Dig", costCurve: "S-shaped" })).toMatchObject({ ok: true, value: { costCurve: "s_curve" } });
  });

  it("resolves allowed values from the vertical pack and accepts their labels", () => {
    const ctx = { pack: getPack("road"), label };
    expect(validateRow(LOCATION_NODE_DEFINITION, { code: "P1", name: "Package 1", nodeType: "Package" }, ctx)).toMatchObject({ ok: true, value: { nodeType: "package" } });
    expect(validateRow(LOCATION_NODE_DEFINITION, { code: "F1", name: "Floor 1", nodeType: "floor" }, ctx)).toEqual({
      ok: false,
      issues: [{ field: "nodeType", message: 'Type must be one of Package, Stretch, Segment, Structure, not "floor"' }],
    });
    expect(validateRow(PARTY_DEFINITION, { name: "Kaveri", roles: "vendor; Subcontractor" }, { label })).toMatchObject({ ok: true, value: { roles: ["vendor", "subcontractor"] } });
  });

  it("takes a BOQ item category from the project's vertical pack, by key or label in any case", () => {
    const building = { pack: getPack("building"), label: (key: string, form: "one" | "many" = "one") => resolveLabel(key, { vertical: "building" }, form) };
    const category = (value: unknown, ctx: typeof building) => validateRow(BOQ_ITEM_DEFINITION, { code: "2.2", name: "RCC M25", category: value }, ctx);
    expect(category("Structure", building)).toMatchObject({ ok: true, value: { category: "structure" } });
    expect(category("  MASONRY ", building)).toMatchObject({ ok: true, value: { category: "masonry" } });
    expect(category("finishes", building)).toMatchObject({ ok: true, value: { category: "finishes" } });
    expect(category("", building)).toMatchObject({ ok: true, value: { category: null } });
    expect(category("RCC", building)).toEqual({ ok: false, issues: [{ field: "category", message: 'Category must be one of Structure, Masonry, Finishes, not "RCC"' }] });
    // Roads have no stage lists of their own yet, so no categories: any value is refused.
    const road = { pack: getPack("road"), label };
    expect(category("Structure", road)).toEqual({ ok: false, issues: [{ field: "category", message: 'Category "Structure" is not allowed: this project has no values to choose from, so leave it empty' }] });
    expect(category(null, road)).toMatchObject({ ok: true, value: { category: null } });
  });

  it("guides a template's category column with the pack's categories", () => {
    expect(fieldGuidance(fieldOf(BOQ_ITEM_DEFINITION, "category")!, { pack: getPack("building"), label: (k, f) => resolveLabel(k, { vertical: "building" }, f) })).toBe(
      "Optional. One of: Structure, Masonry, Finishes. Picks the stages progress is recorded by; empty records started and completed only. An empty cell keeps the saved category.",
    );
    expect(fieldGuidance(fieldOf(BOQ_ITEM_DEFINITION, "category")!, { pack: getPack("road"), label })).toMatch(/^Optional\. Leave empty: this project has no values to choose from\./);
  });

  it("computes fields from their formula and keys rows by their business key", () => {
    expect(computeRow(BOQ_ITEM_DEFINITION, { quantity: "12.5", rate: "100.10", budgetQuantity: null, budgetRate: "90" })).toMatchObject({ amount: "1251.25", budgetAmount: "1125" });
    expect(computeRow(ALLOCATION_DEFINITION, { quantity: "3", rate: null })).toMatchObject({ amount: null });
    const a = businessKeyOf(ALLOCATION_DEFINITION, { itemCode: "2.1", locationCode: "ST1", layer: "gsb", fromChainage: "0", toChainage: "500", side: null });
    expect(a).toBe(businessKeyOf(ALLOCATION_DEFINITION, { itemCode: "2.1 ", locationCode: "st1", layer: "GSB", fromChainage: "0", toChainage: "500" }));
  });

  it("matches the columns of a file by label and alias", () => {
    expect(matchColumns(BOQ_ITEM_DEFINITION, ["Sl No", "Description of item", "UOM", "Qty", "Rate (Rs)", "Amount", "Budget rate"], label, ["contract_money"])).toEqual({ code: 0, name: 1, unit: 2, quantity: 3, rate: 4 });
  });

  it("take custom fields only where the entity stores them", () => {
    const withAttrs = withCustomFields(LOCATION_NODE_DEFINITION, [{ key: "flat_count", label: "Flats", type: "integer" }]);
    expect(withAttrs.fields.at(-1)).toMatchObject({ key: "custom.flat_count", source: "input", custom: true });
    expect(() => withCustomFields(PARTY_DEFINITION, [{ key: "x", label: "X", type: "text" }])).toThrow(/no storage/);
    expect(Object.keys(ENTITY_DEFINITIONS)).toEqual(["boq_item", "allocation", "activity", "location_node", "party"]);
  });
});
