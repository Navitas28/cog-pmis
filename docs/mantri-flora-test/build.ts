/**
 * Builds the Excel files of the "Mantri Flora (CAD test)" project (docs/mantri-flora-test/README.md):
 * parties, locations, BOQ, allocations and schedule. Plain data, no randomness: running it again gives the same files.
 *
 * Run from the repo root:  npx tsx docs/mantri-flora-test/build.ts
 */
import ExcelJS from "exceljs";
import path from "node:path";

const OUT = __dirname;
const DAY = 86_400_000;
const at = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;

export const PROJECT = {
  code: "MFT",
  name: "Mantri Flora (CAD test)",
  customer: "Horizon Realty Developers Pvt Ltd",
  city: "Bengaluru",
  start: "2026-06-01",
};

type Cell = string | number | null;

// ---------- Locations ----------

const FLOORS = [
  { name: "Basement", code: "B" },
  { name: "Ground floor", code: "G" },
  ...Array.from({ length: 10 }, (_, i) => ({ name: `Floor ${i + 1}`, code: String(i + 1) })),
  { name: "Terrace", code: "T" },
] as const;
const TOWERS = [
  { name: "Block A", code: "TA" },
  { name: "Block B", code: "TB" },
  { name: "Block C", code: "TC" },
  { name: "Block D", code: "TD" },
  { name: "Block E", code: "TE" },
] as const;
/** Floors that get masonry, finishes and services: the living floors, not the basement or the terrace slab. */
const LIVING = FLOORS.filter((f) => f.code !== "B" && f.code !== "T");
const floorCode = (tower: string, floor: string) => `${tower}-${floor}`;

function locationRows(): Cell[][] {
  const rows: Cell[][] = [
    ["S1", PROJECT.name, "Site", null],
    ["B1", "Phase 1", "Building", "S1"],
  ];
  for (const t of TOWERS) {
    rows.push([t.code, t.name, "Tower", "B1"]);
    for (const f of FLOORS) rows.push([floorCode(t.code, f.code), f.name, "Floor", t.code]);
  }
  return rows;
}

// ---------- BOQ ----------

interface BoqRow {
  code: string;
  name: string;
  category?: string;
  unit?: string;
  qty?: number;
  rate?: number;
}

const BOQ: BoqRow[] = [
  { code: "P", name: "PRELIMINARIES" },
  { code: "P.1", name: "Site mobilisation, hoarding, site office and temporary services (lump sum)", unit: "LS", qty: 1, rate: 3500000 },
  { code: "1", name: "EARTHWORK AND FOUNDATIONS" },
  { code: "1.1", name: "Excavation for basement and foundations in all types of soil, disposal within 1 km", unit: "Cum", qty: 6800, rate: 310 },
  { code: "1.2", name: "PCC M10 below footings and raft, 100 mm thick", unit: "Cum", qty: 420, rate: 5800 },
  { code: "1.3", name: "RCC M30 in raft foundation (excluding steel)", category: "structure", unit: "Cum", qty: 2600, rate: 8400 },
  { code: "1.4", name: "Reinforcement steel Fe500D for raft, cutting, bending and placing", category: "structure", unit: "MT", qty: 310, rate: 72000 },
  { code: "2", name: "SUPERSTRUCTURE" },
  { code: "2.1", name: "RCC M30 in columns and shear walls (excluding steel)", category: "structure", unit: "Cum", qty: 1900, rate: 8600 },
  { code: "2.2", name: "RCC M30 in beams and slabs (excluding steel)", category: "structure", unit: "Cum", qty: 4200, rate: 8200 },
  { code: "2.3", name: "Reinforcement steel Fe500D, cutting, bending and placing", category: "structure", unit: "MT", qty: 520, rate: 72000 },
  { code: "2.4", name: "Formwork and shuttering for columns, beams and slabs", category: "structure", unit: "Sqm", qty: 38000, rate: 540 },
  { code: "3", name: "MASONRY" },
  { code: "3.1", name: "200 mm thick AAC block masonry in cement mortar 1:6", category: "masonry", unit: "Cum", qty: 1250, rate: 6200 },
  { code: "3.2", name: "100 mm thick AAC block partition walls", category: "masonry", unit: "Sqm", qty: 6400, rate: 990 },
  { code: "4", name: "FINISHES" },
  { code: "4.1", name: "12 mm internal cement plaster 1:4", category: "finishes", unit: "Sqm", qty: 31000, rate: 390 },
  { code: "4.2", name: "20 mm external sand-faced plaster 1:4", category: "finishes", unit: "Sqm", qty: 9800, rate: 460 },
  { code: "4.3", name: "Vitrified tile flooring 600 x 600 mm with skirting", category: "finishes", unit: "Sqm", qty: 11200, rate: 1460 },
  { code: "4.4", name: "Putty and two coats acrylic emulsion paint over primer", category: "finishes", unit: "Sqm", qty: 40800, rate: 172 },
  { code: "5", name: "SERVICES" },
  { code: "5.1", name: "Electrical conduit, wiring and modular switches, per point", unit: "Nos", qty: 3400, rate: 1650 },
  { code: "5.2", name: "Plumbing, drainage and sanitary fixtures, per fixture", unit: "Nos", qty: 380, rate: 18500 },
  { code: "6", name: "EXTERNAL DEVELOPMENT" },
  { code: "6.1", name: "Interlocking paver block internal roads, 80 mm", unit: "Sqm", qty: 4200, rate: 1150 },
  { code: "6.2", name: "RCC storm water drain with cover slabs", unit: "Rmt", qty: 900, rate: 3200 },
];

// Five blocks of thirteen levels: the quantities are scaled up from the two-tower demo.
for (const r of BOQ) if (r.qty && r.unit !== "LS") r.qty = Math.round(r.qty * 3);

export const CONTRACT_VALUE = BOQ.reduce((s, r) => s + (r.qty && r.rate ? r.qty * r.rate : 0), 0);

// ---------- Allocations ----------

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Splits a total over weights in two decimals; the last part takes the rounding so the parts add up exactly. */
function split(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => round2((total * w) / sum));
  const diff = round2(total - parts.reduce((a, b) => a + b, 0));
  parts[parts.length - 1] = round2(parts[parts.length - 1]! + diff);
  return parts;
}

/** How heavy a floor is for structure work: the basement carries retaining walls, the terrace is a lighter slab. */
const FLOOR_WEIGHT: Record<string, number> = { B: 1.3, G: 1.1, T: 0.6 };

function allocationRows(): Cell[][] {
  const rows: Cell[][] = [];
  const leaf = (code: string) => BOQ.find((r) => r.code === code)!;

  // Foundations: one allocation per tower.
  for (const code of ["1.1", "1.2", "1.3", "1.4"]) {
    const q = split(leaf(code).qty!, TOWERS.map(() => 1));
    TOWERS.forEach((t, i) => rows.push([code, t.code, q[i]!]));
  }
  // Structure: every floor of both towers, heavier or lighter by floor.
  for (const code of ["2.1", "2.2", "2.3", "2.4"]) {
    const places = TOWERS.flatMap((t) => FLOORS.map((f) => ({ loc: floorCode(t.code, f.code), w: (FLOOR_WEIGHT[f.code] ?? 1) })));
    const q = split(leaf(code).qty!, places.map((p) => p.w));
    places.forEach((p, i) => rows.push([code, p.loc, q[i]!]));
  }
  // Masonry, finishes, services: the living floors of both towers.
  for (const code of ["3.1", "3.2", "4.1", "4.2", "4.3", "4.4", "5.1", "5.2"]) {
    const places = TOWERS.flatMap((t) => LIVING.map((f) => floorCode(t.code, f.code)));
    const q = split(leaf(code).qty!, places.map(() => 1));
    places.forEach((loc, i) => rows.push([code, loc, q[i]!]));
  }
  // Preliminaries and external development: the whole phase.
  rows.push(["P.1", "B1", leaf("P.1").qty!]);
  for (const code of ["6.1", "6.2"]) rows.push([code, "B1", leaf(code).qty!]);
  return rows;
}

// ---------- Schedule ----------

interface Task {
  wbs: string;
  name: string;
  start?: Date;
  finish?: Date;
  pred?: string;
  location?: string;
  items?: string;
  owner?: string;
}

const dur = (start: Date, days: number) => at(iso(start), days - 1);

function scheduleRows(): Task[] {
  const tasks: Task[] = [];
  const mob = { start: at(PROJECT.start, 0) };
  tasks.push({ wbs: "1", name: "Mobilisation" });
  tasks.push({ wbs: "1.1", name: "Site mobilisation, hoarding and temporary facilities", start: mob.start, finish: dur(mob.start, 12), location: "Phase 1", items: "P.1", owner: "Ravi Kumar" });

  const towerStart: Record<string, Date> = Object.fromEntries(TOWERS.map((t, i) => [t.code, at(PROJECT.start, 7 + i * 21)]));
  let lastPlaster: Date = mob.start;
  let lastPlasterRef = "1.1";
  let majorIndex = 2;
  for (const t of TOWERS) {
    const g = String(majorIndex++);
    const T0 = towerStart[t.code]!;
    const owner = t.code === "TA" || t.code === "TC" || t.code === "TE" ? "Suresh Naik" : "Imran Sheikh";
    tasks.push({ wbs: g, name: `${t.name}` });

    // 1 Foundation
    tasks.push({ wbs: `${g}.1`, name: `${t.name} foundation` });
    const exc = { start: T0, finish: dur(T0, 18) };
    tasks.push({ wbs: `${g}.1.1`, name: `${t.name} excavation`, ...exc, pred: t.code === "TA" ? "1.1FS-5d" : undefined, location: t.name, items: "1.1", owner });
    const pcc = { start: at(iso(T0), 14), finish: dur(at(iso(T0), 14), 10) };
    tasks.push({ wbs: `${g}.1.2`, name: `${t.name} PCC below raft`, ...pcc, pred: `${g}.1.1FS-4d`, location: t.name, items: "1.2", owner });
    const raftStart = at(iso(T0), 26);
    const raft = { start: raftStart, finish: dur(raftStart, 33) };
    tasks.push({ wbs: `${g}.1.3`, name: `${t.name} raft foundation`, ...raft, pred: `${g}.1.2`, location: t.name, items: "1.3, 1.4", owner });

    // 2 Structure, floor by floor
    tasks.push({ wbs: `${g}.2`, name: `${t.name} structure` });
    const structStarts: Date[] = [];
    FLOORS.forEach((f, i) => {
      const start = i === 0 ? at(iso(raft.finish), 1) : at(iso(structStarts[i - 1]!), 19);
      structStarts.push(start);
      tasks.push({
        wbs: `${g}.2.${i + 1}`,
        name: `${t.name} ${f.name} structure`,
        start,
        finish: dur(start, 18),
        pred: i === 0 ? `${g}.1.3` : `${g}.2.${i}`,
        location: `${t.name} > ${f.name}`,
        items: "2.1, 2.2, 2.3, 2.4",
        owner,
      });
    });

    // 3 Blockwork, 4 plaster, 5 floors and paint, 6 services on the living floors
    const phases = [
      { n: 3, label: "blockwork", items: "3.1, 3.2", days: 16, lag: 10, after: "structure", owner: "Ganesh Block Works" },
      { n: 4, label: "plaster", items: "4.1, 4.2", days: 16, lag: 7, after: "blockwork", owner },
      { n: 5, label: "flooring and paint", items: "4.3, 4.4", days: 18, lag: 5, after: "plaster", owner },
      { n: 6, label: "electrical and plumbing", items: "5.1, 5.2", days: 14, lag: 0, after: "blockwork", owner: "Prime Electricals" },
    ];
    const startsByPhase: Record<string, Date[]> = {};
    for (const ph of phases) {
      tasks.push({ wbs: `${g}.${ph.n}`, name: `${t.name} ${ph.label}` });
      startsByPhase[ph.label] = [];
      LIVING.forEach((f, i) => {
        const structIdx = FLOORS.findIndex((x) => x.code === f.code);
        const predWbs =
          ph.after === "structure" ? `${g}.2.${structIdx + 1}` : `${g}.${ph.after === "blockwork" ? 3 : 4}.${i + 1}`;
        const predStart = ph.after === "structure" ? structStarts[structIdx]! : startsByPhase[ph.after]![i]!;
        const predDays = ph.after === "structure" ? 18 : ph.after === "blockwork" ? 16 : 16;
        const start = at(iso(predStart), predDays + ph.lag);
        startsByPhase[ph.label]!.push(start);
        tasks.push({
          wbs: `${g}.${ph.n}.${i + 1}`,
          name: `${t.name} ${f.name} ${ph.label}`,
          start,
          finish: dur(start, ph.days),
          pred: `${predWbs}${ph.lag ? `FS+${ph.lag}d` : ""}`,
          location: `${t.name} > ${f.name}`,
          items: ph.items,
          owner: ph.owner,
        });
      });
      startsByPhase[ph.label] = startsByPhase[ph.label]!;
    }
    // Remember where this tower's flooring and paint ends, for the external works below.
    const lastFlooring = startsByPhase["flooring and paint"]!.at(-1)!;
    const end = dur(lastFlooring, 18);
    if (end > lastPlaster) {
      lastPlaster = end;
      lastPlasterRef = `${g}.5.${LIVING.length}`;
    }
  }

  const extStart = at(iso(lastPlaster), -30);
  tasks.push({ wbs: String(majorIndex), name: "External development and handover" });
  tasks.push({ wbs: `${majorIndex}.1`, name: "Internal roads and paving", start: extStart, finish: dur(extStart, 60), pred: `${lastPlasterRef}FS-30d`, location: "Phase 1", items: "6.1", owner: "Suresh Naik" });
  tasks.push({ wbs: `${majorIndex}.2`, name: "Storm water drains", start: extStart, finish: dur(extStart, 45), pred: `${lastPlasterRef}FS-30d`, location: "Phase 1", items: "6.2", owner: "Suresh Naik" });
  const handover = at(iso(dur(extStart, 60)), 1);
  tasks.push({ wbs: `${majorIndex}.3`, name: "Snagging and handover", start: handover, finish: dur(handover, 21), pred: `${majorIndex}.1, ${majorIndex}.2`, owner: "Ravi Kumar" });
  return tasks;
}

// ---------- Workbooks ----------

async function save(file: string, build: (wb: ExcelJS.Workbook) => void) {
  const wb = new ExcelJS.Workbook();
  build(wb);
  await wb.xlsx.writeFile(path.join(OUT, file));
  console.log("wrote", file);
}

function sheetWithHeader(wb: ExcelJS.Workbook, name: string, header: string[], rows: Cell[][], widths: number[]) {
  const ws = wb.addWorksheet(name);
  ws.addRow(header).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  return ws;
}

async function main() {
  await save("01-parties.xlsx", (wb) =>
    sheetWithHeader(
      wb,
      "Parties",
      ["Name", "Roles"],
      [
        [PROJECT.customer, "customer"],
        ["Shree Ready Mix Concrete", "vendor"],
        ["Bharat Steel Traders", "vendor"],
        ["Ganesh Block Works", "subcontractor"],
        ["Prime Electricals", "subcontractor"],
      ],
      [40, 20],
    ),
  );

  await save("02-locations.xlsx", (wb) => sheetWithHeader(wb, "Locations", ["Code", "Location", "Type", "Parent code"], locationRows(), [14, 32, 14, 14]));

  await save("03-boq.xlsx", (wb) => {
    const ws = wb.addWorksheet("BOQ");
    ws.mergeCells("A1:G1");
    ws.getCell("A1").value = `BILL OF QUANTITIES - ${PROJECT.name.toUpperCase()}, ${PROJECT.city.toUpperCase()}`;
    ws.mergeCells("A2:G2");
    ws.getCell("A2").value = `Name of work: Civil, finishing and services works for five residential blocks (Rev 0). Client: ${PROJECT.customer}`;
    ws.addRow([]);
    ws.addRow(["Item No.", "Description of Item", "Category", "Unit", "Qty", "Rate (Rs)", "Amount (Rs)"]).font = { bold: true };
    for (const r of BOQ) {
      const row = ws.addRow([r.code, r.name, r.category ?? null, r.unit ?? null, r.qty ?? null, r.rate ?? null, null]);
      if (r.qty !== undefined && r.rate !== undefined) row.getCell(7).value = { formula: `E${row.number}*F${row.number}`, result: r.qty * r.rate };
      else row.font = { bold: true };
    }
    [10, 70, 12, 8, 12, 14, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  });

  await save("04-allocations.xlsx", (wb) => sheetWithHeader(wb, "Allocations", ["Item code", "Location code", "Quantity"], allocationRows(), [12, 16, 14]));

  await save("05-schedule.xlsx", (wb) => {
    const ws = wb.addWorksheet("Programme");
    ws.mergeCells("A1:H1");
    ws.getCell("A1").value = `CONSTRUCTION PROGRAMME - ${PROJECT.name.toUpperCase()} (Rev 0)`;
    ws.addRow([]);
    ws.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "Location", "BOQ items", "Responsible"]).font = { bold: true };
    for (const t of scheduleRows()) {
      ws.addRow([t.wbs, t.name, t.start ? dmy(t.start) : null, t.finish ? dmy(t.finish) : null, t.pred ?? null, t.location ?? null, t.items ?? null, t.owner ?? null]);
    }
    [10, 54, 12, 12, 18, 28, 20, 20].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  });

  const tasks = scheduleRows();
  const dated = tasks.filter((t) => t.start && t.finish);
  const finish = dated.reduce((m, t) => (t.finish! > m ? t.finish! : m), dated[0]!.finish!);
  console.log(`contract value Rs ${CONTRACT_VALUE.toLocaleString("en-IN")}, ${tasks.length} schedule rows, finish ${iso(finish)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
