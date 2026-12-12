import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { MAX_ROWS, readWorkbook } from "./workbook";

/** A workbook with one sheet per entry: a header row, then `rows` data rows. */
function book(sheets: Record<string, number>, extraRef?: string) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const aoa: (string | number)[][] = [["Item No.", "Description"]];
    for (let i = 1; i <= rows; i++) aoa.push([String(i), `Row ${i}`]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (extraRef) ws["!ref"] = extraRef;
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
const rowsScore = (rows: unknown[][]) => rows.length;

describe("readWorkbook row cap", () => {
  it("reads a sheet that fills the cap exactly", async () => {
    const data = await readWorkbook(book({ BOQ: MAX_ROWS - 1 }), undefined, rowsScore);
    expect(data.rows).toHaveLength(MAX_ROWS);
    expect(data.rows.at(-1)![0]).toBe(String(MAX_ROWS - 1));
  });

  it("refuses a sheet with data past the cap instead of dropping rows", async () => {
    await expect(readWorkbook(book({ BOQ: MAX_ROWS }), undefined, rowsScore)).rejects.toThrow(/Sheet "BOQ" has more than 20,000 rows/);
    await expect(readWorkbook(book({ BOQ: MAX_ROWS }), "BOQ", rowsScore)).rejects.toThrow(/Split it/);
  });

  it("ignores empty formatted rows past the cap", async () => {
    const data = await readWorkbook(book({ BOQ: 10 }, `A1:B${MAX_ROWS + 500}`), undefined, rowsScore);
    expect(data.rows).toHaveLength(11);
  });

  it("does not refuse the chosen sheet for another sheet's size", async () => {
    const data = await readWorkbook(book({ BOQ: 10, Log: MAX_ROWS + 5 }), "BOQ", rowsScore);
    expect(data.rows).toHaveLength(11);
  });
});
