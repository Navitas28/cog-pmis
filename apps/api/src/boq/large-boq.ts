/**
 * A large BOQ workbook for performance tests (backlog F2): sections > items > sub-items with dotted codes, shaped like
 * the sample BOQ the importer reads. The default shape gives exactly 10,000 rows (16 sections, 384 items and 9,600
 * sub-items). Values are deterministic, so tests can assert on totals.
 * Used by the API tests and the end-to-end tests, which import it the way a user would.
 */
import * as XLSX from "xlsx";

export interface LargeBoqShape {
  sections: number;
  itemsPerSection: number;
  subItemsPerItem: number;
}

export const LARGE_BOQ_SHAPE: LargeBoqShape = { sections: 16, itemsPerSection: 24, subItemsPerItem: 25 };

export interface LargeBoqRow {
  code: string;
  description: string;
  unit: string | null;
  /** Whole quantities and rates in rupees with paise, so every amount is exact. */
  quantity: number | null;
  rate: number | null;
}

const UNITS = ["Cum", "Sqm", "Rmt", "MT", "Nos"];
const TRADES = ["Earthwork", "Concrete", "Masonry", "Plaster", "Flooring", "Painting", "Plumbing", "Electrical"];

/** The rows in file order. Sub-item n of item i in section s has quantity 10 + (s * i * n) % 90 and rate 100.25 + n. */
export function largeBoqRows(shape: LargeBoqShape = LARGE_BOQ_SHAPE): LargeBoqRow[] {
  const rows: LargeBoqRow[] = [];
  for (let s = 1; s <= shape.sections; s++) {
    const trade = TRADES[(s - 1) % TRADES.length]!;
    rows.push({ code: String(s), description: `${trade.toUpperCase()} - PACKAGE ${s}`, unit: null, quantity: null, rate: null });
    for (let i = 1; i <= shape.itemsPerSection; i++) {
      rows.push({ code: `${s}.${i}`, description: `${trade} work group ${s}.${i}`, unit: null, quantity: null, rate: null });
      for (let n = 1; n <= shape.subItemsPerItem; n++) {
        rows.push({
          code: `${s}.${i}.${n}`,
          description: `${trade} item ${s}.${i}.${n}, all leads and lifts`,
          unit: UNITS[(s + i + n) % UNITS.length]!,
          quantity: 10 + ((s * i * n) % 90),
          rate: 100.25 + n,
        });
      }
    }
  }
  return rows;
}

/** The rows as an .xlsx file with one header row, the layout the importer detects on its own. */
export function buildLargeBoq(shape: LargeBoqShape = LARGE_BOQ_SHAPE): Buffer {
  const aoa: (string | number | null)[][] = [["Item No.", "Description of Item", "Unit", "Qty", "Rate (Rs)"]];
  for (const r of largeBoqRows(shape)) aoa.push([r.code, r.description, r.unit, r.quantity, r.rate]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "BOQ");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
