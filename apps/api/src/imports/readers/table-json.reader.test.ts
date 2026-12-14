import { describe, expect, it } from "vitest";
import { TableJsonReader, tableJsonBytes } from "./table-json.reader";

const reader = new TableJsonReader();

describe("table JSON reader", () => {
  it("reads named tables of cells, keeping numbers, booleans and blanks, with each cell's text", async () => {
    const bytes = tableJsonBytes([
      { name: "Locations", rows: [["Code", "Name", "Floors", "Active"], ["T1", " Tower 1 ", 12, true], ["T2", "", null, false]] },
      { name: "Empty", rows: [] },
    ]);
    const book = await reader.open(bytes, { maxRows: 100 });
    expect(book.sheets).toEqual(["Locations", "Empty"]);
    expect(book.table("Locations")).toEqual({
      rows: [
        ["Code", "Name", "Floors", "Active"],
        ["T1", "Tower 1", 12, true],
        ["T2", null, null, false],
      ],
      texts: [
        ["Code", "Name", "Floors", "Active"],
        ["T1", "Tower 1", "12", "true"],
        ["T2", null, null, "false"],
      ],
    });
    expect(book.table("Empty")).toEqual({ rows: [], texts: [] });
    expect(() => book.table("Missing")).toThrow('The file has no table "Missing".');
  });

  it("refuses files that are not table JSON, and tables over the row limit", async () => {
    await expect(reader.open(Buffer.from("not json"), { maxRows: 10 })).rejects.toThrow("This file is not a table file of the import engine.");
    await expect(reader.open(Buffer.from(JSON.stringify({ version: 1, tables: [{ name: "A", rows: [[{}]] }] })), { maxRows: 10 })).rejects.toThrow("This file is not a table file of the import engine.");
    const big = tableJsonBytes([{ name: "A", rows: [["Code"], ["1"], ["2"], ["3"]] }]);
    await expect(reader.open(big, { maxRows: 2 })).rejects.toThrow('Table "A" has more than 2 rows.');
  });

  it("is never offered for uploads, and recognises only its own files", () => {
    expect(reader.hidden).toBe(true);
    expect(reader.accepts({ name: "x.json", bytes: tableJsonBytes([{ name: "A", rows: [] }]) })).toBe(true);
    expect(reader.accepts({ name: "x.json", bytes: Buffer.from('{"other": 1}') })).toBe(false);
  });
});
