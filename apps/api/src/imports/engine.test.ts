import { BOQ_ITEM_DEFINITION, getPack, LOCATION_NODE_DEFINITION, PARTY_DEFINITION, resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { detectLayout, ignoredColumns, isGuidanceRow, planRows, suggestMapping } from "./engine";
import type { ImportCell, ImportTable } from "./readers/reader";

const label = (key: string, form: "one" | "many" = "one") => resolveLabel(key, { vertical: "building" }, form);
const table = (rows: ImportCell[][]): ImportTable => ({ rows, texts: rows.map((r) => r.map((c) => (c === null ? null : String(c)))) });

describe("import engine", () => {
  it("finds the header below title rows, on the sheet that looks like the entity", () => {
    const notes = table([["Read me"], ["Anything"]]);
    const parties = table([["Vendor list 2026"], [null], ["Company name", "GSTIN", "Roles"], ["Acme", "27AAA", "Vendor"]]);
    expect(detectLayout(PARTY_DEFINITION, [{ name: "Notes", table: notes }, { name: "Parties", table: parties }], label)).toEqual({ sheet: "Parties", headerRow: 2 });
  });

  it("maps by the saved mapping first, then by labels and aliases", () => {
    const headers = ["Vendor", "Company", "GSTIN"];
    expect(suggestMapping(PARTY_DEFINITION, headers, label, [], null)).toEqual({ name: 1, taxId: 2 });
    expect(suggestMapping(PARTY_DEFINITION, headers, label, [], { name: "vendor" })).toEqual({ name: 0, taxId: 2 });
  });

  it("never maps a column the role does not see, and reports it as ignored", () => {
    const headers = ["Code", "Name", "Rate", "Unit"];
    expect(suggestMapping(BOQ_ITEM_DEFINITION, headers, label, [], null)).not.toHaveProperty("rate");
    expect(ignoredColumns(BOQ_ITEM_DEFINITION, headers, label, [])).toEqual([{ column: 2, header: "Rate" }]);
    expect(ignoredColumns(BOQ_ITEM_DEFINITION, headers, label, ["contract_money", "cost"])).toEqual([]);
  });

  it("plans create, update with only changed fields, skip and error with the cell's column", () => {
    const t = table([
      ["Name", "Roles", "Tax id"],
      ["Required. Text.", "Optional. One or more", "Optional. Text."],
      ["Acme", "Vendor", "27AAA"],
      ["Beta Builders", "customer", "29BBB"],
      ["Gamma", "Customer, Vendor", null],
      [null, null, null],
      ["Delta", "Landlord", null],
      ["acme ", null, null],
    ]);
    const rows = planRows({
      definition: PARTY_DEFINITION,
      context: { label },
      visible: [],
      table: t,
      headerRow: 0,
      mapping: { name: 0, roles: 1, taxId: 2 },
      existing: [
        { id: "b", values: { name: "Beta Builders", roles: ["customer"], taxId: "29BBB" } },
        { id: "g", values: { name: "GAMMA", roles: ["vendor"], taxId: "X1" } },
      ],
    });
    expect(rows.map((r) => [r.rowNumber, r.action])).toEqual([
      [3, "create"],
      [4, "skip"],
      [5, "update"],
      [7, "error"],
      [8, "error"],
    ]);
    const gamma = rows[2]!;
    expect(gamma.recordId).toBe("g");
    expect(gamma.values).toEqual({ name: "Gamma", roles: ["customer", "vendor"], taxId: null });
    expect(gamma.before).toEqual({ name: "GAMMA", roles: ["vendor"], taxId: "X1" });
    expect(rows[3]!.issues).toEqual([{ field: "roles", column: 1, message: expect.stringMatching(/^Roles must be one of/) }]);
    expect(rows[4]!.issues[0]!.message).toBe("Row 3 has the same name; each row must be different.");
  });

  it("needs required fields for new records only, and reads node types from the vertical pack", () => {
    const t = table([
      ["Code", "Location", "Type"],
      ["T1", "Tower 1 renamed", null],
      ["T9", "Tower 9", null],
      ["T8", "Tower 8", "spaceship"],
    ]);
    const rows = planRows({
      definition: LOCATION_NODE_DEFINITION,
      context: { label, pack: getPack("building") },
      visible: [],
      table: t,
      headerRow: 0,
      mapping: { code: 0, name: 1 },
      existing: [{ id: "t1", values: { code: "T1", name: "Tower 1", nodeType: "tower" } }],
    });
    expect(rows.map((r) => r.action)).toEqual(["update", "error", "error"]);
    expect(rows[1]!.issues).toEqual([{ field: "nodeType", column: null, message: "Type is required for a new record; map a column to it." }]);
  });

  it("recognises the template's guidance row", () => {
    expect(isGuidanceRow(["Required. Text.", null, "Optional. Date."])).toBe(true);
    expect(isGuidanceRow(["Acme", "Optional."])).toBe(false);
  });
});
