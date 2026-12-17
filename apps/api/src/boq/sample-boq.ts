/**
 * Builds sample BOQ workbooks shaped like real contractor files (title rows, merged title cells,
 * letter sub-items, multi-row descriptions, subtotals, unit spellings). Used by tests and for demos.
 * Run `npx tsx src/boq/sample-boq.ts` to write them: the building and road BOQs to docs/guides/files, where the tester
 * guides and the e2e tests take them, and the tower BOQ to docs/samples.
 */
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";

type Row = [string | number | null, string | null, string | null, number | null, number | null];

const BUILDING_ROWS: Row[] = [
  [1, "EARTHWORK", null, null, null],
  [1.1, "Excavation for foundation in all types of soil including disposal within 50 m lead", null, null, null],
  ["a", "Ordinary soil", "Cum", 1850, 290],
  ["b", "Soft rock", "Cum", 420, 640],
  ["c", "Hard rock requiring blasting", "Cum", 160, 1180],
  [1.2, "Filling in plinth with excavated earth in 15 cm layers,", "Cum", 640, 195],
  [null, "including watering and compaction", null, null, null],
  [null, "Sub Total - Earthwork", null, null, null],
  [2, "CONCRETE WORKS", null, null, null],
  [2.1, "PCC 1:4:8 below footings", "Cum", 95, 5650],
  [2.2, "RCC M25 in footings, columns, beams and slabs (excluding steel)", "Cum", 1240, 7750],
  [2.3, "Reinforcement steel Fe500D, cutting, bending and placing", "MT", 148, 71500],
  [3, "MASONRY", null, null, null],
  [3.1, "200 mm thick AAC block masonry in CM 1:6", "Cum", 690, 6150],
  [3.2, "100 mm thick AAC block partition", "Sqm", 2400, 980],
  [4, "FINISHES", null, null, null],
  [4.1, "12 mm internal plaster in CM 1:4", "Sqm", 9800, 385],
  [4.2, "Two coats acrylic emulsion over primer", "Sqm", 9800, 168],
  [4.3, "Vitrified tile flooring 600x600 mm", "Sqm", 3100, 1450],
];

const ROAD_ROWS: Row[] = [
  ["A", "SITE CLEARANCE AND EARTHWORK", null, null, null],
  ["A1", "Clearing and grubbing road land", "Ha", 18.5, 42000],
  ["A2", "Construction of embankment with approved borrow material", "Cum", 145000, 385],
  ["A3", "Construction of subgrade, 97% MDD", "Cum", 92000, 420],
  ["B", "GRANULAR AND BITUMINOUS COURSES", null, null, null],
  ["B1", "Granular sub-base, grading III", "Cum", 37200, 1650],
  ["B2", "Wet mix macadam", "Cum", 45000, 1950],
  ["B3", "Dense bituminous macadam, 50 mm", "MT", 20880, 7800],
  ["B4", "Bituminous concrete, 40 mm", "MT", 16128, 8900],
  ["C", "CROSS DRAINAGE", null, null, null],
  ["C1", "RCC box culvert 2 m x 2 m", "Nos", 6, 1850000],
  ["C2", "Hume pipe culvert 1200 mm", "Rmt", 240, 14500],
];

export async function buildSampleBoq(kind: "building" | "road"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  ws.mergeCells("A1:F1");
  ws.getCell("A1").value = kind === "building" ? "BILL OF QUANTITIES - NEELVANA RESIDENCY, TOWER 1" : "BILL OF QUANTITIES - HOSAKERE BYPASS, KM 0 TO 10";
  ws.mergeCells("A2:F2");
  ws.getCell("A2").value = "Name of work: Civil and finishing works (Rev 2)";
  ws.addRow([]);
  ws.addRow(["Item No.", "Description of Item", "Unit", "Qty", "Rate (Rs)", "Amount (Rs)"]);
  const rows = kind === "building" ? BUILDING_ROWS : ROAD_ROWS;
  for (const [code, desc, unit, qty, rate] of rows) {
    const r = ws.addRow([code, desc, unit, qty, rate, null]);
    if (qty !== null && rate !== null) r.getCell(6).value = { formula: `D${r.number}*E${r.number}`, result: qty * rate };
  }
  ws.getColumn(2).width = 70;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Tower-wise BOQ in the old .xls format, shaped like real tender BOQs: notes rows, split codes ("EXV-" | 1 | "a)"),
 * "-000" sections, quantity per location columns, "R/o" rate-only items, unlabelled sub-items, bullet lines,
 * a repeated sub-item letter, a priced row without code, subtotal and tax rows.
 */
export function buildSampleTowerBoq(): Buffer {
  const H = ["Sl. No.", "Tender item No.", null, "Item Description", "UNIT", "PODIUM", "TOWER A", "TOWER B", "TOTAL QTY", "RATE", "AMOUNT"];
  const row = (sl: number | string | null, pre: string | null, no: number | string | null, desc: string, unit: string | null, p: number | null, a: number | null, b: number | null, total: number | string | null, rate: number | null) => {
    const amount = typeof total === "number" && rate !== null ? total * rate : null;
    return [sl, pre, no, desc, unit, p, a, b, total, rate, amount];
  };
  const aoa: (string | number | null)[][] = [
    ["Residential Towers - Civil Works - Blocks A, B and Podium"],
    H,
    [null, null, null, "NOTES FOR EARTHWORK: rates include site clearance, dewatering, shoring and disposal within the plot.", null, null, null, null, null, null, null],
    row("A", "EXV-", "000", "EXCAVATION", null, null, null, null, null, null),
    row(1, "EXV-", 1, "General excavation by mechanical means in all types of soil", null, null, null, null, null, null),
    [null, null, null, "The zero level will be measured from the formed level of this item", null, null, null, null, null, null, null],
    row(null, null, "a)", "Upto 1.5 m depth", "Cum", 8300, 1000, 1000, 10300, 78),
    row(null, null, "b)", "1.5 m to 3.0 m", "Cum", 4500, 467, 467, 5434, 86),
    row(null, null, "c)", "3.0 m to 4.5 m", "Cum", null, null, null, "R/o", 119),
    row(2, "EXV-", 2, "Excavation in hard rock by chiselling", "Cum", null, 167, 167, 334, 1540),
    row(null, null, null, "Sub Total for Excavation", null, null, null, null, null, null),
    row("B", "CON-", "000", "CONCRETE", null, null, null, null, null, null),
    row(3, "CON-", 1, "RCC M25 for shear walls", null, null, null, null, null, null),
    row(null, null, null, "Ground floor to first floor", "Cum", null, 25, 25, 50, 3957),
    row(null, null, null, "First floor to second floor", "Cum", null, 25, 25, 50, 3968),
    row(4, "CON-", 2, "Formwork for slabs, all heights", null, null, null, null, null, null),
    row(null, null, "a)", "Ground floor slab", "Sqm", 1200, 800, 800, 2800, 240),
    row(null, null, "b)", "First floor slab", "Sqm", null, 780, 780, 1560, 252),
    row(null, null, "b)", "Second floor slab", "Sqm", null, 760, 760, 1520, 263),
    row(null, null, "c)", "Porch slab", "Sqm", null, null, null, null, 349),
    row(5, "CON-", 3, "Providing waterproofing with crystalline system", "Sqm", 900, 300, 300, 1500, 410),
    [null, null, "-", "Brush application of Protex A slurry", null, null, null, null, null, null, null],
    [null, null, "-", "Protekta flex joint on construction joints", null, null, null, null, null, null, null],
    [null, null, null, "BATCHING PLANT - CONCRETE PRODUCED AT SITE", null, null, null, null, 2093.8, null, null],
    [null, null, null, "Extra for pumping above 30 m", "Cum", null, 12, 10, 22, 1500, 33000],
    row(null, null, null, "TOTAL", null, null, null, null, null, null),
    row(null, null, null, "Service tax @4%", null, null, null, null, null, null),
    row(null, null, null, "GRAND TOTAL", null, null, null, null, null, null),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!merges"] = [XLSX.utils.decode_range("A1:K1"), XLSX.utils.decode_range("B2:C2")];
  const summary = XLSX.utils.aoa_to_sheet([["ABSTRACT"], ["Sl No.", "Item Description", "Amount"], ["A", "Excavation", 1500000], ["B", "Concrete", 2400000]]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, summary, "ABSTRACT");
  XLSX.utils.book_append_sheet(wb, ws, "BOQ");
  return XLSX.write(wb, { type: "buffer", bookType: "xls" }) as Buffer;
}

if (require.main === module) {
  void (async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const guideFiles = path.join(__dirname, "../../../../docs/guides/files");
    const samples = path.join(__dirname, "../../../../docs/samples");
    fs.mkdirSync(guideFiles, { recursive: true });
    fs.mkdirSync(samples, { recursive: true });
    fs.writeFileSync(path.join(guideFiles, "sample-building-boq.xlsx"), await buildSampleBoq("building"));
    fs.writeFileSync(path.join(guideFiles, "sample-road-boq.xlsx"), await buildSampleBoq("road"));
    fs.writeFileSync(path.join(samples, "sample-tower-boq.xls"), buildSampleTowerBoq());
    console.log(`Written to ${guideFiles} and ${samples}`);
  })();
}
