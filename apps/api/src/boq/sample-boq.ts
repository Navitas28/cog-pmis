/**
 * Builds sample BOQ workbooks shaped like real contractor files (title rows, merged title cells,
 * letter sub-items, multi-row descriptions, subtotals, unit spellings). Used by tests and for demos.
 * Run `npx tsx src/boq/sample-boq.ts` to write them to docs/samples.
 */
import ExcelJS from "exceljs";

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
  ws.getCell("A1").value = kind === "building" ? "BILL OF QUANTITIES - RESIDENTIAL TOWER, WHITEFIELD" : "BILL OF QUANTITIES - SH-17 WIDENING";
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

if (require.main === module) {
  void (async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = path.join(__dirname, "../../../../docs/samples");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "sample-building-boq.xlsx"), await buildSampleBoq("building"));
    fs.writeFileSync(path.join(dir, "sample-road-boq.xlsx"), await buildSampleBoq("road"));
    console.log(`Written to ${dir}`);
  })();
}
