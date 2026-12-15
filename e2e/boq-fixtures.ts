import ExcelJS from "exceljs";

/**
 * Contract BOQ sheets for the project import journeys (e2e/project-import.spec.ts), built in memory so no customer
 * file is committed. Their codes are the contract's, never the schedule's outline numbers, so every row has to be
 * paired with the draft BOQ items the schedule made.
 */

type Cell = string | number | null;

async function sheet(rows: Cell[][]): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  for (const r of rows) ws.addRow(r);
  return {
    name: "Contract BOQ.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await wb.xlsx.writeBuffer()),
  };
}

const HEADER: Cell[] = ["Sl. No.", "Tender item No.", null, "Item Description", "UNIT", "TOTAL QTY", "RATE", "AMOUNT"];
/** A group or item heading: a code split over two columns ("EXV-" and "1"), as the customer's BOQ writes it. */
const head = (sl: string | null, prefix: string, no: string, name: string): Cell[] => [sl, prefix, no, name, null, null, null, null];
/** A priced line; a lettered sub-item ("a)") when `prefix` is null. */
const line = (sl: string | null, prefix: string | null, no: string, name: string, unit: string, qty: number, rate: number): Cell[] => [sl, prefix, no, name, unit, qty, rate, qty * rate];

/**
 * A contract BOQ laid out like the customer's (Mantri Flora) for docs/samples/project.mpp: notes and subtotals, a code
 * split over two columns, lettered sub-items, names written a little differently from the schedule's task names.
 *
 * It prices every draft leaf of the schedule but one. The schedule names two items the same twice ("Columns & around
 * columns - M40", "Beams - M20") and has a "Slabs" item beside a "Slabs" group: those rows tie between the drafts and
 * are paired by hand. The file has one row for the two "Columns & around columns - M40" drafts, so the second is
 * priced in the grid. "Carting away" is a new item.
 */
export function floraBoq() {
  const sub = (no: string, name: string, unit: string, qty: number, rate: number) => line(null, null, no, name, unit, qty, rate);
  return sheet([
    HEADER,
    [null, null, null, "NOTES FOR EARTHWORK EXCAVATION AND FILLING Unless otherwise specified", null, null, null, null],
    head("A", "EXV-", "000", "EXCAVATION"),
    head("1", "EXV-", "1", "General Excavation by mechanical means (using JCB, Poclains etc.), in all kinds of soils"),
    sub("a)", "Upto 1.5m depth", "Cum", 13300, 78),
    sub("b)", "1.5 m to 3.00 m", "Cum", 13300, 86),
    sub("c)", "3.00 m to 4.50 m", "Cum", 6401, 119),
    head("2", "EXV-", "2", "General Excavation in Hard rock / boulders (more than 1/2 Cum in size)"),
    sub("a)", "upto 1.5 m depth", "Cum", 801, 1615),
    sub("b)", "1.5 m to 3.00 m", "Cum", 351, 1744),
    sub("c)", "3.00 m to 4.50 m", "Cum", 40, 1873),
    head("3", "EXV-", "3", "Excavation in all soils for foundations"),
    sub("a)", "upto 1.5 m depth", "Cum", 2400, 92),
    sub("b)", "1.5 m to 3.00 m", "Cum", 1800, 104),
    sub("c)", "3.00 m to 4.50 m", "Cum", 650, 131),
    line("8", "EXV-", "8", "Carting away surplus excavated earth/Rock, debris", "Cum", 29499, 26),
    [null, null, null, "Sub total for Earthwork", null, null, null, 5690572],
    head("B", "CON-", "000", "CONCRETE"),
    head("10", "CON-", "1", "P.C.C."),
    sub("a)", "PCC 1:5:10", "Cum", 420, 3150),
    sub("b)", "PCC 1:4:8", "Cum", 380, 3290),
    sub("c)", "PCC 1:3:6", "Cum", 260, 3420),
    sub("d)", "PCC 1:2:4", "Cum", 90, 3640),
    line("11", "CON-", "2", "Footings and Raft", "Cum", 4440, 3577),
    head("12", "CON-", "3", "Foundations"),
    sub("a)", "Isolated footings", "Cum", 610, 3577),
    sub("b)", "Combined footings", "Cum", 340, 3577),
    sub("c)", "Grade slab", "Cum", 290, 3480),
    sub("d)", "Retaining walls", "Cum", 520, 3610),
    line("13", "CON-", "4", "Columns & around columns - M40", "Cum", 640, 4310),
    line("14", "CON-", "6", "Columns & around columns - M35", "Cum", 310, 4120),
    line("15", "CON-", "7", "Columns & around columns - M30", "Cum", 300, 3960),
    line("16", "CON-", "8", "Columns & around columns - M25", "Cum", 290, 3780),
    line("17", "CON-", "9", "Columns & around columns - M20", "Cum", 410, 3610),
    head("18", "CON-", "10", "Sump tank, Storm water sump"),
    sub("a)", "Bottom slab", "Cum", 80, 3463),
    sub("b)", "Walls", "Cum", 55, 3473),
    sub("c)", "Top slab", "Cum", 45, 3463),
    line("19", "CON-", "11", "Beams - M20", "Cum", 110, 3720),
    line("19A", "CON-", "12", "Beams - M20", "Cum", 1140, 3720),
    line("20", "CON-", "13", "Slabs at ground floor", "Cum", 380, 3690),
    head("21", "CON-", "14", "Slabs"),
    sub("a)", "Sloped slabs", "Cum", 140, 3920),
    sub("b)", "Porch slab", "Cum", 35, 3810),
    head("22", "CON-", "15", "Staircase at all levels & heights"),
    sub("a)", "Staircase - Waist slab at all levels", "Cum", 160, 3880),
    head("23", "CON-", "16", "OH Tank"),
    sub("a)", "Bottom slab", "Cum", 30, 3590),
    sub("b)", "Walls", "Cum", 42, 3610),
    sub("c)", "Top slab", "Cum", 28, 3590),
    sub("d)", "Drop fascias (100mm thk.)", "Cum", 18, 3960),
    sub("e)", "Chejjas / Lofts (75mm thk.)", "Cum", 22, 3960),
    sub("f)", "Lintels in all levels", "Cum", 64, 3840),
    head("24", "CON-", "17", "Swimming pool"),
    sub("a)", "Walls", "Cum", 48, 3790),
    line("25", "CON-", "18", "Shear Walls - M45", "Cum", 220, 4480),
    line("26", "CON-", "19", "Shear Walls - M40", "Cum", 210, 4310),
    line("27", "CON-", "20", "Shear Walls - M35", "Cum", 200, 4120),
    line("28", "CON-", "21", "Shear Walls - M30", "Cum", 190, 3960),
    line("29", "CON-", "22", "Shear Walls - M25", "Cum", 180, 3780),
    head("30", "CON-", "23", "Shear Walls - M20"),
    sub("a)", "Extra for every additional height of staging of 5m (plan area to be measured)", "Sqm", 900, 85),
    [null, null, null, "Sub Total for Concrete", null, null, null, 16505770],
  ]);
}

/**
 * A contract BOQ for docs/guides/files/tower-block-schedule.xml, whose drafts are "Columns", "Slabs" and "Plaster" under
 * "CONCRETE" and "FINISHES". "Columns in RCC M30" and "Slabs in RCC M25" pair by name; "Internal plastering 12 mm" shares too little
 * with "Plaster" and is paired by hand.
 */
export function towerBlockBoq() {
  return sheet([
    HEADER,
    head("A", "CON-", "000", "Concrete"),
    line("1", "CON-", "1", "Columns in RCC M30", "Cum", 120, 4200),
    line("2", "CON-", "2", "Slabs in RCC M25", "Cum", 260, 3900),
    head("B", "FIN-", "000", "Finishes"),
    line("3", "FIN-", "1", "Internal plastering 12 mm thick in cement mortar", "Sqm", 5400, 310),
  ]);
}
