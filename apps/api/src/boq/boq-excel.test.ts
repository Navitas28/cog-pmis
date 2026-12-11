import { describe, expect, it } from "vitest";
import { detectHeader, interpretRows, normalizeUnit, readWorkbook } from "./boq-excel";
import { buildSampleBoq } from "./sample-boq";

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
    expect(r.skippedRows.some((s) => s.reason === "Subtotal row")).toBe(true);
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
    expect(msgs).toContain("3:Item code is missing");
    expect(msgs).toContain("4:Rate cannot be negative");
    expect(msgs.some((m) => m.startsWith("5:Code 2 appears more than once"))).toBe(true);
  });

  it("normalises common unit spellings", () => {
    expect(normalizeUnit("Cum")).toBe("m3");
    expect(normalizeUnit("Sq.m")).toBe("m2");
    expect(normalizeUnit("Nos")).toBe("No");
    expect(normalizeUnit("Rmt")).toBe("m");
    expect(normalizeUnit("Bags")).toBe("Bags");
  });
});
