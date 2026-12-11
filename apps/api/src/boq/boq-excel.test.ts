import { describe, expect, it } from "vitest";
import { detectHeader, interpretRows, normalizeUnit, readWorkbook, suggestLocationColumns } from "./boq-excel";
import { buildSampleBoq, buildSampleTowerBoq } from "./sample-boq";

describe("BOQ Excel parsing", () => {
  it("finds the header below title rows and maps columns", async () => {
    const { rows } = await readWorkbook(await buildSampleBoq("building"));
    const h = detectHeader(rows)!;
    expect(h.headerRow).toBe(3);
    expect(h.mapping).toEqual({ code: 0, name: 1, unit: 2, quantity: 3, rate: 4, amount: 5 });
  });

  it("builds the sub-item tree, merges multi-row descriptions and skips subtotals", async () => {
    const { rows } = await readWorkbook(await buildSampleBoq("building"));
    const h = detectHeader(rows)!;
    const r = interpretRows(rows, h.headerRow, h.mapping);
    const codes = r.items.map((i) => i.code);
    expect(codes).toContain("1.1.a");
    expect(r.items.find((i) => i.code === "1.1.a")!.parentCode).toBe("1.1");
    expect(r.items.find((i) => i.code === "1.1")!.isLeaf).toBe(false);
    expect(r.items.find((i) => i.code === "1.2")!.description).toBe("including watering and compaction");
    expect(r.skippedRows.some((s) => s.reason === "Total or tax row")).toBe(true);
    expect(r.items.find((i) => i.code === "1.1.a")!.unit).toBe("m3");
    expect(r.items.find((i) => i.code === "2.3")!.unit).toBe("MT");
    expect(r.errorCount).toBe(0);
    expect(r.totalAmount).toBeGreaterThan(0);
  });

  it("handles letter-and-number road codes (A > A1)", async () => {
    const { rows } = await readWorkbook(await buildSampleBoq("road"));
    const h = detectHeader(rows)!;
    const r = interpretRows(rows, h.headerRow, h.mapping);
    expect(r.items.find((i) => i.code === "B3")!.quantity).toBe(20880);
    expect(r.items.find((i) => i.code === "B3")!.parentCode).toBe("B");
    expect(r.items.find((i) => i.code === "B")!.isLeaf).toBe(false);
    expect(r.errorCount).toBe(0);
  });

  it("reports errors per row for bad numbers, missing codes and duplicates", () => {
    const rows = [
      ["Item No", "Description", "Unit", "Qty", "Rate"],
      ["1", "Concrete", "cum", "abc", 100],
      [null, "No code but has qty", "cum", 5, 10],
      ["2", "Steel", "MT", 3, -5],
      ["2", "Duplicate", "MT", 1, 1],
    ];
    const r = interpretRows(rows, 0, { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 });
    const msgs = r.items.flatMap((i) => i.issues.map((x) => `${i.rowNumber}:${x.message}`));
    expect(msgs).toContain("2:Quantity is not a number");
    expect(r.skippedRows).toContainEqual({ rowNumber: 3, reason: "Priced row without a code (check in Excel)" });
    expect(msgs).toContain("4:Rate cannot be negative");
    expect(msgs.some((m) => m.startsWith("5:Code 2 appears more than once"))).toBe(true);
  });

  it("normalises common unit spellings", () => {
    expect(normalizeUnit("Cum")).toBe("m3");
    expect(normalizeUnit("Sq.m")).toBe("m2");
    expect(normalizeUnit("Nos")).toBe("No");
    expect(normalizeUnit("Rmt")).toBe("m");
    expect(normalizeUnit("Bags")).toBe("bag");
    expect(normalizeUnit("Drums")).toBe("Drums");
  });

  describe("tower-wise tender BOQ in .xls (real-world layout)", () => {
    const parse = async () => {
      const wb = await readWorkbook(buildSampleTowerBoq());
      const h = detectHeader(wb.rows)!;
      const locs = suggestLocationColumns(wb.rows, h.headerRow, h.mapping);
      return { wb, h, locs, r: interpretRows(wb.rows, h.headerRow, h.mapping, { texts: wb.texts, locationColumns: locs.map((l) => l.index) }) };
    };
    const find = (r: Awaited<ReturnType<typeof parse>>["r"], code: string) => r.items.find((i) => i.code === code)!;

    it("reads .xls, skips the abstract sheet and picks the BOQ sheet", async () => {
      const { wb, h, locs } = await parse();
      expect(wb.sheet).toBe("BOQ");
      expect(h.mapping).toMatchObject({ code: 1, name: 3, unit: 4, quantity: 8, rate: 9, amount: 10 });
      expect(locs.map((l) => l.header)).toEqual(["PODIUM", "TOWER A", "TOWER B"]);
    });

    it("joins split codes, nests letter sub-items and -000 sections", async () => {
      const { r } = await parse();
      expect(find(r, "EXV-1").parentCode).toBe("EXV-000");
      expect(find(r, "EXV-1.a").parentCode).toBe("EXV-1");
      expect(find(r, "EXV-1").description).toBe("The zero level will be measured from the formed level of this item");
      expect(find(r, "EXV-1.a").locationQuantities).toEqual({ 5: 8300, 6: 1000, 7: 1000 });
      expect(r.errorCount).toBe(0);
    });

    it("treats R/o and blank-quantity priced lines as rate-only, not errors", async () => {
      const { r } = await parse();
      expect(find(r, "EXV-1.c").rateOnly).toBe(true);
      expect(find(r, "CON-2.c").rateOnly).toBe(true);
    });

    it("numbers unlabelled sub-items and keeps a repeated letter", async () => {
      const { r } = await parse();
      expect(find(r, "CON-1.a").name).toBe("Ground floor to first floor");
      expect(find(r, "CON-1.b").name).toBe("First floor to second floor");
      expect(find(r, "CON-2.b2").name).toBe("Second floor slab");
    });

    it("folds bullet lines into the description and skips notes, totals, tax and uncoded rows", async () => {
      const { r } = await parse();
      expect(find(r, "CON-3").description).toBe("Brush application of Protex A slurry Protekta flex joint on construction joints");
      const reasons = r.skippedRows.map((s) => s.reason);
      expect(reasons).toContain("Note");
      expect(reasons.filter((x) => x === "Total or tax row")).toHaveLength(4);
      expect(reasons).toContain("Priced row without a code (check in Excel)");
      expect(reasons).toContain("Quantity-only row without a code");
    });
  });

  it("nests trade codes under their section whatever the separator, including FW-ooo typed with letter o", () => {
    const rows = [
      ["Code", "Description", "Unit", "Qty", "Rate"],
      ["CON-000", "Concrete", null, null, null],
      ["CON.007", "RCC M25", "Cum", 10, 100],
      ["CON-8", "RCC M30", "Cum", 10, 100],
      ["FW-ooo", "Formwork", null, null, null],
      ["FW-1", "Slabs", "Sqm", 5, 50],
    ];
    const r = interpretRows(rows, 0, { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 });
    expect(Object.fromEntries(r.items.map((i) => [i.code, i.parentCode]))).toEqual({ "CON-000": null, "CON.007": "CON-000", "CON-8": "CON-000", "FW-ooo": null, "FW-1": "FW-ooo" });
  });

  it("repairs 1.10 that Excel stored as 1.1", () => {
    const rows = [["Sl #", "Item of work", "Unit", "Qty", "Rate"], [1, "Civil", null, null, null], ...Array.from({ length: 9 }, (_, i) => [Number(`1.${i + 1}`), `Item ${i + 1}`, "No", 1, 10]), [1.1, "Item 10", "No", 1, 10]];
    const r = interpretRows(rows, 0, { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 });
    expect(r.errorCount).toBe(0);
    expect(r.items.find((i) => i.name === "Item 10")!.code).toBe("1.10");
  });
});

