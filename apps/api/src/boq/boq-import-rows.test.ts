import { BOQ_ITEM_DEFINITION, type EntityDefinition, resolveLabel, SENSITIVITY_TAGS } from "@pmis/shared";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import type { ExistingRecord, SourceRow } from "../imports/adapter";
import { detectLayout, headerCells, suggestMapping } from "../imports/engine";
import { ExcelReader } from "../imports/readers/excel.reader";
import type { ImportCell, ImportTable } from "../imports/readers/reader";
import { amountColumn, normalizeUnit, readBoqRows, withLocationFields } from "./boq-import-rows";
import { buildSampleBoq, buildSampleTowerBoq } from "./sample-boq";

const label = (key: string, form: "one" | "many" = "one") => resolveLabel(key, { vertical: "building" }, form);
const table = (rows: ImportCell[][]): ImportTable => ({ rows, texts: rows.map((r) => r.map((c) => (c === null ? null : String(c)))) });

/** Reads a file the way the import engine does: the sheet and header it detects, the mapping it suggests, then the BOQ reading. */
async function readFile(file: Buffer, def: EntityDefinition = BOQ_ITEM_DEFINITION, existing: ExistingRecord[] = []) {
  const book = await new ExcelReader().open(file, { maxRows: 20_000 });
  const sheets = book.sheets.map((name) => ({ name, table: book.table(name) }));
  const layout = detectLayout(def, sheets, label);
  const t = sheets.find((s) => s.name === layout.sheet)!.table;
  const headers = headerCells(t, layout.headerRow);
  const mapping = suggestMapping(def, headers, label, SENSITIVITY_TAGS, null);
  const rows = readBoqRows({ table: t, headerRow: layout.headerRow, mapping, existing, amountColumn: amountColumn(def, headers, label, SENSITIVITY_TAGS), label });
  return { ...layout, mapping, rows, ...index(rows) };
}

function index(rows: SourceRow[]) {
  const items = rows.filter((r) => !r.ignored);
  const find = (code: string) => {
    const r = items.find((i) => i.cells.code === code);
    if (!r) throw new Error(`No item ${code} in ${items.map((i) => i.cells.code).join(", ")}`);
    return r;
  };
  const messages = items.flatMap((i) => (i.issues ?? []).map((x) => `${i.rowNumber}:${x.level ?? "error"}:${x.message}`));
  return { items, find, messages, ignored: rows.filter((r) => r.ignored).map((r) => ({ rowNumber: r.rowNumber, reason: r.ignored })) };
}

const readRows = (rows: ImportCell[][], mapping: Record<string, number>, existing: ExistingRecord[] = []) => index(readBoqRows({ table: table(rows), headerRow: 0, mapping, existing, label }));

describe("BOQ import: reading a sheet into items", () => {
  it("finds the header below title rows and maps columns by the importers' synonyms", async () => {
    const r = await readFile(await buildSampleBoq("building"));
    expect(r.headerRow).toBe(3);
    expect(r.mapping).toEqual({ code: 0, name: 1, unit: 2, quantity: 3, rate: 4 });
  });

  it("builds the sub-item tree, merges multi-row descriptions and leaves out subtotals", async () => {
    const r = await readFile(await buildSampleBoq("building"));
    expect(r.items.map((i) => i.cells.code)).toContain("1.1.a");
    expect(r.find("1.1.a").cells.parentCode).toBe("1.1");
    expect(r.find("1.1").cells.quantity).toBeNull();
    expect(r.find("1.2").cells.description).toBe("including watering and compaction");
    expect(r.ignored.some((s) => s.reason === "Total or tax row")).toBe(true);
    // A left-out row keeps its text, so the check shows which row it was.
    expect(r.rows.find((s) => s.ignored === "Total or tax row")?.cells).toEqual({ name: expect.stringMatching(/^Sub ?total/i) });
    expect(r.find("1.1.a").cells.unit).toBe("m3");
    expect(r.find("2.3").cells.unit).toBe("MT");
    expect(r.messages.filter((m) => m.includes(":error:"))).toEqual([]);
  });

  it("handles letter-and-number road codes (A > A1)", async () => {
    const r = await readFile(await buildSampleBoq("road"));
    expect(r.find("B3").cells.quantity).toBe(20880);
    expect(r.find("B3").cells.parentCode).toBe("B");
    expect(r.find("B").cells.parentCode).toBeNull();
    expect(r.messages.filter((m) => m.includes(":error:"))).toEqual([]);
  });

  it("reports problems per row and leaves out priced rows without a code", () => {
    const r = readRows(
      [
        ["Item No", "Description", "Unit", "Qty", "Rate"],
        ["1", "Concrete", "cum", "abc", 100],
        [null, "No code but has qty", "cum", 5, 10],
        ["2", "Steel", "MT", 3, -5],
        ["3", "Rate without quantity, amount given", "MT", null, 10],
      ],
      { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 },
    );
    // The engine validates the cells: "abc" and -5 reach it as written.
    expect(r.find("1").cells.quantity).toBe("abc");
    expect(r.find("2").cells.rate).toBe(-5);
    expect(r.ignored).toContainEqual({ rowNumber: 3, reason: "Priced row without a code (check in Excel)" });
    expect(r.messages).toContain("5:warning:Rate-only item: no quantity yet");
  });

  it("reads numbers written with separators and rupee signs, and a quantity missing next to an amount is an error", () => {
    const r = index(
      readBoqRows({
        table: table([
          ["Code", "Description", "Unit", "Qty", "Rate", "Amount"],
          ["1", "Steel", "MT", "1,250.5", "Rs. 71,500", null],
          ["2", "Cement", "Bag", null, 380, 38000],
          ["3", "Sand", "Cum", 10, 100, 5000],
        ]),
        headerRow: 0,
        mapping: { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 },
        existing: [],
        amountColumn: 5,
        label,
      }),
    );
    expect(r.find("1").cells).toMatchObject({ quantity: "1250.5", rate: "71500" });
    expect(r.messages).toContain("3:error:Quantity is missing");
    expect(r.messages.some((m) => m.startsWith("4:warning:Amount 5,000 differs from quantity x rate"))).toBe(true);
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
    const towers = [
      { code: "POD", name: "Podium" },
      { code: "TA", name: "Tower A" },
      { code: "TB", name: "Tower B" },
      { code: "F1-A", name: "Floor 1" },
      { code: "F1-B", name: "Floor 1" },
      { code: "A", name: "Block A" },
    ];
    const def = withLocationFields(BOQ_ITEM_DEFINITION, towers, "Quantity per location");
    const parse = () => readFile(buildSampleTowerBoq(), def);

    it("reads .xls, skips the abstract sheet, picks the BOQ sheet and matches location columns by name", async () => {
      const r = await parse();
      expect(r.sheet).toBe("BOQ");
      // "Tender item No." beats "Sl. No."; the Amount column is not imported, and location "A" does not catch it.
      expect(r.mapping).toEqual({ code: 1, name: 3, unit: 4, quantity: 8, rate: 9, "location.POD": 5, "location.TA": 6, "location.TB": 7 });
    });

    it("joins split codes, nests letter sub-items and -000 sections", async () => {
      const r = await parse();
      expect(r.find("EXV-1").cells.parentCode).toBe("EXV-000");
      expect(r.find("EXV-1.a").cells.parentCode).toBe("EXV-1");
      expect(r.find("EXV-1").cells.description).toBe("The zero level will be measured from the formed level of this item");
      expect(r.find("EXV-1.a").cells).toMatchObject({ "location.POD": 8300, "location.TA": 1000, "location.TB": 1000 });
      expect(r.find("EXV-1").cells).toMatchObject({ "location.POD": null, quantity: null });
      expect(r.messages.filter((m) => m.includes(":error:"))).toEqual([]);
    });

    it("treats R/o and blank-quantity priced lines as rate-only, not errors", async () => {
      const r = await parse();
      expect(r.find("EXV-1.c").cells.quantity).toBeNull();
      expect(r.find("EXV-1.c").issues).toContainEqual(expect.objectContaining({ message: "Rate-only item: no quantity yet", level: "warning" }));
      expect(r.find("CON-2.c").issues).toContainEqual(expect.objectContaining({ message: "Rate-only item: no quantity yet" }));
    });

    it("numbers unlabelled sub-items and keeps a repeated letter", async () => {
      const r = await parse();
      expect(r.find("CON-1.a").cells.name).toBe("Ground floor to first floor");
      expect(r.find("CON-1.a").issues).toContainEqual(expect.objectContaining({ message: "No code in the file; numbered as CON-1.a" }));
      expect(r.find("CON-1.b").cells.name).toBe("First floor to second floor");
      expect(r.find("CON-2.b2").cells.name).toBe("Second floor slab");
    });

    it("folds bullet lines into the description and leaves out notes, totals, tax and uncoded rows", async () => {
      const r = await parse();
      expect(r.find("CON-3").cells.description).toBe("Brush application of Protex A slurry Protekta flex joint on construction joints");
      const reasons = r.ignored.map((s) => s.reason);
      expect(reasons).toContain("Note");
      expect(reasons.filter((x) => x === "Total or tax row")).toHaveLength(4);
      expect(reasons).toContain("Priced row without a code (check in Excel)");
      expect(reasons).toContain("Quantity-only row without a code");
    });

    it("gives a location name several locations share only by its code", () => {
      const floor = def.fields.filter((f) => f.key.startsWith("location.F1"));
      expect(floor.map((f) => [f.label, f.aliases])).toEqual([
        ["Floor 1 (F1-A)", ["F1-A"]],
        ["Floor 1 (F1-B)", ["F1-B"]],
      ]);
    });
  });

  it("takes the quantity from the location columns when the total is empty, and warns when they disagree", () => {
    const def = withLocationFields(BOQ_ITEM_DEFINITION, [{ code: "TA", name: "Tower A" }, { code: "TB", name: "Tower B" }], "Quantity per location");
    expect(def.fields.at(-1)).toMatchObject({ matchExact: true, group: "Quantity per location", source: "input" });
    const r = readRows(
      [
        ["Code", "Description", "Unit", "Tower A", "Tower B", "Qty", "Rate"],
        ["1", "Slabs", "Sqm", 10.25, 20.5, null, 100],
        ["2", "Walls", "Sqm", 10, 10, 25, 100],
      ],
      { code: 0, name: 1, unit: 2, "location.TA": 3, "location.TB": 4, quantity: 5, rate: 6 },
    );
    expect(r.find("1").cells.quantity).toBe("30.75");
    expect(r.messages).toContain("3:warning:Quantities per location add up to 20, total quantity says 25");
  });

  it("nests trade codes under their section whatever the separator, including FW-ooo typed with letter o", () => {
    const r = readRows(
      [
        ["Code", "Description", "Unit", "Qty", "Rate"],
        ["CON-000", "Concrete", null, null, null],
        ["CON.007", "RCC M25", "Cum", 10, 100],
        ["CON-8", "RCC M30", "Cum", 10, 100],
        ["FW-ooo", "Formwork", null, null, null],
        ["FW-1", "Slabs", "Sqm", 5, 50],
      ],
      { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 },
    );
    expect(Object.fromEntries(r.items.map((i) => [i.cells.code, i.cells.parentCode]))).toEqual({ "CON-000": null, "CON.007": "CON-000", "CON-8": "CON-000", "FW-ooo": null, "FW-1": "FW-ooo" });
  });

  it("repairs 1.10 that Excel stored as 1.1", () => {
    const rows = [["Sl #", "Item of work", "Unit", "Qty", "Rate"], [1, "Civil", null, null, null], ...Array.from({ length: 9 }, (_, i) => [Number(`1.${i + 1}`), `Item ${i + 1}`, "No", 1, 10]), [1.1, "Item 10", "No", 1, 10]];
    const r = readRows(rows, { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 });
    expect(r.messages.filter((m) => m.includes(":error:"))).toEqual([]);
    expect(r.items.find((i) => i.cells.name === "Item 10")!.cells.code).toBe("1.10");
    expect(r.messages).toContain("12:warning:Code read as 1.10 (Excel showed 1.1)");
  });

  it("places items of a partial file under parents already in the BOQ, and a parent code column wins over the code", () => {
    const existing = [
      { id: "a", values: { code: "1", parentCode: null } },
      { id: "b", values: { code: "1.1", parentCode: "1" } },
      { id: "c", values: { code: "9", parentCode: null } },
    ];
    const r = readRows(
      [
        ["Code", "Description", "Unit", "Qty", "Rate", "Parent code"],
        ["1.2", "Columns", "Cum", 5, 100, null],
        ["1.3", "Beams", "Cum", 5, 100, "9"],
        ["1", "Concrete renamed", null, null, null, null],
      ],
      { code: 0, name: 1, unit: 2, quantity: 3, rate: 4, parentCode: 5 },
      existing,
    );
    expect(r.find("1.2").cells.parentCode).toBe("1");
    expect(r.find("1.3").cells.parentCode).toBe("9");
    // Item 1 keeps its sub-item 1.1, which the file does not mention: it stays a parent without a quantity.
    expect(r.find("1").cells.quantity).toBeNull();
  });

  it("skips the template's guidance row and keeps a sheet written from the template as it is", () => {
    const file = XLSX.utils.aoa_to_sheet([
      ["Code", "BOQ item", "Unit", "Quantity", "Rate"],
      ["Required. Text.", "Required. Text.", "Optional. Text.", "Optional. Number, up to 4 decimals.", "Optional. Amount, up to 2 decimals."],
      ["1", "Concrete", null, null, null],
      ["1.1", "Slabs", "m3", 10, 100],
    ]);
    const t = table(XLSX.utils.sheet_to_json<ImportCell[]>(file, { header: 1, defval: null }));
    const r = index(readBoqRows({ table: t, headerRow: 0, mapping: { code: 0, name: 1, unit: 2, quantity: 3, rate: 4 }, existing: [], label }));
    expect(r.items.map((i) => [i.rowNumber, i.cells.code, i.cells.parentCode])).toEqual([
      [3, "1", null],
      [4, "1.1", "1"],
    ]);
    expect(r.ignored).toEqual([]);
  });
});
