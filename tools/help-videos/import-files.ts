/**
 * Invented files for playlist 4 of the help videos, "Start from MS Project or Primavera" (docs/video-series.md,
 * finding 1): the real customer files of walkthrough steps 18, 20 and 22 can never be shown, so these stand in for
 * them, for an invented project.
 *
 * - `msProjectFile()`: the MS Project programme of "Tamarind Grove", two residential towers of ground and three floors,
 *   as MS Project XML (the converter cannot write .mpp; MS Project saves and opens this format as it is). Outline:
 *   trade (BOQ group), item (BOQ item), tower, floor. One floor is misspelt ("Secnd floor") and the painting names a
 *   range of floors, so the import has a warning and a note to show.
 * - `contractBoqFile()`: the customer's contract BOQ for it, numbered its own way (A1, B2 ...), with names written a
 *   little differently from the programme's, one item the programme names once but the contract splits in two (brick
 *   masonry 230 mm and 115 mm, a tie to choose by hand), and two items the programme never names.
 * - `primaveraFile()`: a Primavera P6 XER schedule of "Neelvana Residency" (the project of playlist 3), whose activities
 *   name their location and BOQ items in user fields, with P6 Activity IDs, activity codes, lags, a six day calendar
 *   with a holiday, and one activity naming an item that is not in the BOQ yet.
 *
 * Dates are written from a fixed start and moved by whole weeks when the file is made (`shiftDays`), so the videos
 * read the same on any recording day (states.ts). `npx tsx tools/help-videos/import-files.ts` writes the committed
 * copies in docs/guides/files, at the written dates.
 */
import ExcelJS from "exceljs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const at = (base: string, days: number) => iso(Date.parse(`${base}T00:00:00Z`) + days * DAY_MS);

/** The invented project of playlist 4. */
export const TAMARIND = {
  name: "Tamarind Grove",
  code: "TG-01",
  city: "Mysuru",
  customer: "Mayurika Habitats Pvt Ltd",
  /** The file names a customer would give them. */
  scheduleFileName: "Tamarind Grove programme Rev 3.xml",
  boqFileName: "Tamarind Grove contract BOQ.xlsx",
} as const;

/** The first Monday of the programme as written. */
export const PROGRAMME_START = "2026-08-31";

interface Task {
  name: string;
  children?: Task[];
  /** Weeks from the tower's start, and length in weeks, for a leaf. */
  week?: number;
  weeks?: number;
  /** Outline names of the leaves it follows, finish to start, in the same tower. */
  after?: string[];
}

const FLOORS = ["Ground floor", "First floor", "Second floor", "Third floor"];
/** A trade item spread over the floors of a tower: each floor starts `step` weeks after the one below. */
const floors = (first: number, weeks: number, step: number, after: (i: number) => string[], names = FLOORS): Task[] =>
  names.map((name, i) => ({ name, week: first + step * i, weeks, after: after(i) }));

/** One tower's work under one item; `key` names a leaf for links: "<item>|<leaf name>". */
function programme(tower: "Tower A" | "Tower B"): { item: string; group: string; leaves: Task[] }[] {
  const masonryFloors = tower === "Tower B" ? ["Ground floor", "First floor", "Secnd floor", "Third floor"] : FLOORS;
  return [
    { group: "EARTHWORK", item: "Excavation for foundations", leaves: [{ name: tower, week: 0, weeks: 2 }] },
    { group: "CONCRETE", item: "PCC M10 below footings", leaves: [{ name: tower, week: 2, weeks: 1, after: [`Excavation for foundations|${tower}`] }] },
    { group: "CONCRETE", item: "RCC M25 footings", leaves: [{ name: tower, week: 3, weeks: 2, after: [`PCC M10 below footings|${tower}`] }] },
    { group: "EARTHWORK", item: "Backfilling around foundations", leaves: [{ name: tower, week: 5, weeks: 1, after: [`RCC M25 footings|${tower}`] }] },
    {
      group: "CONCRETE",
      item: "RCC M25 columns",
      leaves: floors(5, 1, 3, (i) => [i === 0 ? `RCC M25 footings|${tower}` : `RCC M25 beams and slabs|${FLOORS[i - 1]}`]),
    },
    { group: "CONCRETE", item: "RCC M25 beams and slabs", leaves: floors(6, 2, 3, (i) => [`RCC M25 columns|${FLOORS[i]}`]) },
    { group: "MASONRY", item: "Brick masonry", leaves: floors(10, 2, 3, (i) => [`RCC M25 beams and slabs|${FLOORS[i]}`], masonryFloors) },
    { group: "FINISHES", item: "Internal plastering", leaves: floors(12, 2, 3, (i) => [`Brick masonry|${masonryFloors[i]}`]) },
    { group: "FINISHES", item: "External painting", leaves: [{ name: "Ground floor to Third floor", week: 23, weeks: 3, after: [`Internal plastering|Third floor`] }] },
  ];
}

/** Tower B starts two weeks after Tower A. */
const TOWER_OFFSET_WEEKS = { "Tower A": 0, "Tower B": 2 } as const;
const GROUPS = ["EARTHWORK", "CONCRETE", "MASONRY", "FINISHES"];

/**
 * The MS Project XML of Tamarind Grove, its dates moved by `shiftDays` (a whole number of weeks): a six day week of
 * 8 hours, every leaf with its duration and links.
 */
export function msProjectXml(shiftDays = 0): string {
  const start = at(PROGRAMME_START, shiftDays);
  // Outline: group > item > tower > floor (or the tower itself as the leaf).
  type Node = { name: string; level: number; outline: string; leaf?: { week: number; weeks: number; after: string[]; tower: string; item: string }; children: Node[] };
  const roots: Node[] = GROUPS.map((g, gi) => ({ name: g, level: 1, outline: String(gi + 1), children: [] }));
  const towerA = programme("Tower A");
  for (const [ii, entry] of towerA.entries()) {
    const group = roots[GROUPS.indexOf(entry.group)]!;
    const item: Node = { name: entry.item, level: 2, outline: `${group.outline}.${group.children.length + 1}`, children: [] };
    group.children.push(item);
    for (const tower of ["Tower A", "Tower B"] as const) {
      const leaves = programme(tower)[ii]!.leaves;
      const offset = TOWER_OFFSET_WEEKS[tower];
      const leaf = (t: Task) => ({ week: t.week! + offset, weeks: t.weeks!, after: t.after ?? [], tower, item: entry.item });
      if (leaves.length === 1 && leaves[0]!.name === tower) {
        item.children.push({ name: tower, level: 3, outline: `${item.outline}.${item.children.length + 1}`, leaf: leaf(leaves[0]!), children: [] });
      } else {
        const t: Node = { name: tower, level: 3, outline: `${item.outline}.${item.children.length + 1}`, children: [] };
        item.children.push(t);
        for (const l of leaves) t.children.push({ name: l.name, level: 4, outline: `${t.outline}.${t.children.length + 1}`, leaf: leaf(l), children: [] });
      }
    }
  }
  // Order by group, keeping each group's items in the order above.
  const all: Node[] = [];
  const walk = (n: Node) => {
    all.push(n);
    n.children.forEach(walk);
  };
  roots.forEach(walk);
  const uid = new Map(all.map((n, i) => [n, i + 1]));
  // Leaves by "<tower>|<item>|<leaf name>", for links; a leaf named by its tower is "<tower>|<item>|<tower>".
  const leafKey = new Map<string, Node>();
  for (const n of all) if (n.leaf) leafKey.set(`${n.leaf.tower}|${n.leaf.item}|${n.name}`, n);
  const dateOf = (week: number, end: boolean) => `${at(start, week * 7 + (end ? -2 : 0))}T${end ? "17:00:00" : "08:00:00"}`;
  const span = (n: Node): [number, number] => {
    if (n.leaf) return [n.leaf.week, n.leaf.week + n.leaf.weeks];
    const s = n.children.map(span);
    return [Math.min(...s.map((x) => x[0])), Math.max(...s.map((x) => x[1]))];
  };
  const task = (n: Node) => {
    const [s, e] = span(n);
    const links = (n.leaf?.after ?? []).map((a) => {
      const [item, name] = a.split("|");
      const pred = leafKey.get(`${n.leaf!.tower}|${item}|${name}`);
      if (!pred) throw new Error(`No task ${a} in ${n.leaf!.tower}`);
      return `<PredecessorLink><PredecessorUID>${uid.get(pred)}</PredecessorUID><Type>1</Type></PredecessorLink>`;
    });
    const duration = n.leaf ? `<Duration>PT${n.leaf.weeks * 48}H0M0S</Duration>` : "";
    return `    <Task><UID>${uid.get(n)}</UID><ID>${uid.get(n)}</ID><Name>${n.name}</Name><WBS>${n.outline}</WBS><OutlineNumber>${n.outline}</OutlineNumber><OutlineLevel>${n.level}</OutlineLevel><Summary>${n.leaf ? 0 : 1}</Summary><Start>${dateOf(s, false)}</Start><Finish>${dateOf(e, true)}</Finish>${duration}${links.join("")}</Task>`;
  };
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Project xmlns="http://schemas.microsoft.com/project">',
    "  <SaveVersion>14</SaveVersion>",
    `  <Name>${TAMARIND.scheduleFileName}</Name>`,
    `  <Title>${TAMARIND.name} - construction programme</Title>`,
    "  <MinutesPerDay>480</MinutesPerDay>",
    "  <MinutesPerWeek>2880</MinutesPerWeek>",
    "  <Tasks>",
    `    <Task><UID>0</UID><ID>0</ID><Name>${TAMARIND.name} - construction programme</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>`,
    ...all.map(task),
    "  </Tasks>",
    "</Project>",
    "",
  ].join("\n");
}

type Cell = string | number | null;

/** The contract BOQ rows: code, description, unit, quantity, rate; a heading has no unit. */
const CONTRACT: [string, string, string?, number?, number?][] = [
  ["A", "EARTHWORK"],
  ["A1", "Excavation for foundations in all kinds of soil up to 3 m depth, including dewatering", "Cum", 2850, 285],
  ["A2", "Backfilling around foundations with excavated earth in 200 mm layers, well compacted", "Cum", 1120, 165],
  ["A3", "Disposal of surplus earth within a lead of 2 km", "Cum", 1730, 140],
  ["B", "CONCRETE WORK"],
  ["B1", "PCC M10 (1:3:6) below footings, 100 mm thick", "Cum", 96, 5450],
  ["B2", "RCC M25 in footings, including shuttering", "Cum", 410, 7850],
  ["B3", "RCC M25 in columns, including shuttering", "Cum", 380, 8650],
  ["B4", "RCC M25 in beams and slabs, including shuttering", "Cum", 1240, 8400],
  ["B5", "Reinforcement steel Fe500D, cut, bent and placed", "MT", 182, 72500],
  ["C", "MASONRY"],
  ["C1", "Brick masonry 230 mm thick in CM 1:6", "Cum", 690, 6150],
  ["C2", "Brick masonry 115 mm thick in CM 1:4", "Sqm", 2400, 1050],
  ["D", "FINISHES"],
  ["D1", "Internal plastering 12 mm thick in CM 1:4", "Sqm", 18600, 265],
  ["D2", "External painting with two coats of exterior emulsion over primer", "Sqm", 9800, 145],
];

/** The contract BOQ workbook, laid out as a customer sends it: a title, the work's name, then the table. */
export async function contractBoqWorkbook(): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Contract BOQ");
  ws.columns = [{ width: 9 }, { width: 70 }, { width: 8 }, { width: 10 }, { width: 12 }, { width: 14 }];
  ws.addRow([`BILL OF QUANTITIES - ${TAMARIND.name.toUpperCase()}, TWO RESIDENTIAL TOWERS (G+3)`]);
  ws.addRow([`Customer: ${TAMARIND.customer}. Civil works, Rev 0`]);
  ws.addRow([]);
  ws.addRow(["Item No.", "Description of Item", "Unit", "Qty", "Rate (Rs)", "Amount (Rs)"]);
  for (const [code, name, unit, qty, rate] of CONTRACT) {
    const row: Cell[] = unit ? [code, name, unit, qty!, rate!, null] : [code, name];
    const r = ws.addRow(row);
    if (unit) r.getCell(6).value = { formula: `D${r.number}*E${r.number}`, result: qty! * rate! };
  }
  return wb;
}

/** A P6 date-time, "2026-09-01 08:00". */
const p6 = (day: string, end: boolean) => `${day} ${end ? "17:00" : "08:00"}`;

/** The Primavera P6 XER of Neelvana Residency (playlist 3's project), its dates moved by `shiftDays`. */
export function primaveraXer(shiftDays = 0): string {
  // Written from Tuesday 1 September 2026, the first day of playlist 3's programme (states.ts).
  const day = (n: number) => at("2026-09-01", n + shiftDays);
  type Act = { id: number; code: string; name: string; wbs: number; start: number; days: number; type?: string; boq?: string; location?: string; floor?: number };
  const acts: Act[] = [
    { id: 7000, code: "A1000", name: "Site mobilisation", wbs: 5101, start: 0, days: 0, type: "TT_Mile" },
    { id: 7001, code: "A1010", name: "Excavation and filling", wbs: 5101, start: 0, days: 25, boq: "1.1, 1.2", location: "Block A" },
    { id: 7002, code: "A1020", name: "PCC below footings", wbs: 5101, start: 3, days: 14, boq: "2.1", location: "Block A" },
  ];
  for (let f = 1; f <= 5; f++) acts.push({ id: 7002 + f, code: `A10${20 + 10 * f}`, name: `Floor ${f} slab`, wbs: 5102, start: 42 + 14 * (f - 1), days: 12, boq: "2.2, 2.3", location: `Tower 1 > Floor ${f}`, floor: f });
  for (let f = 1; f <= 5; f++) acts.push({ id: 7007 + f, code: `A1${(70 + 10 * f).toString().padStart(3, "0")}`, name: `Floor ${f} blockwork`, wbs: 5103, start: 42 + 14 * (f - 1) + 21, days: 15, boq: "3.1, 3.2", location: `Tower 1 > Floor ${f}`, floor: f });
  acts.push({ id: 7013, code: "A1130", name: "Terrace waterproofing", wbs: 5103, start: 42 + 14 * 4 + 21 + 7, days: 10, boq: "5.1", location: "Tower 1 > Floor 5" });
  acts.push({ id: 7014, code: "A1140", name: "Structure complete", wbs: 5102, start: 42 + 14 * 4 + 12, days: 0, type: "TT_FinMile" });
  const byCode = new Map(acts.map((a) => [a.code, a]));
  // Links: [successor, predecessor, type, lag in working days].
  const links: [string, string, string, number][] = [
    ["A1010", "A1000", "PR_FS", 0],
    ["A1020", "A1010", "PR_SS", 2],
    ["A1030", "A1020", "PR_FS", 0],
    ["A1040", "A1030", "PR_FS", 0],
    ["A1050", "A1040", "PR_FS", 0],
    ["A1060", "A1050", "PR_FS", 0],
    ["A1070", "A1060", "PR_FS", 0],
    ["A1080", "A1030", "PR_FS", 7],
    ["A1090", "A1040", "PR_FS", 7],
    ["A1090", "A1080", "PR_FS", 0],
    ["A1100", "A1050", "PR_FS", 7],
    ["A1100", "A1090", "PR_FS", 0],
    ["A1110", "A1060", "PR_FS", 7],
    ["A1110", "A1100", "PR_FS", 0],
    ["A1120", "A1070", "PR_FS", 7],
    ["A1120", "A1110", "PR_FS", 0],
    ["A1130", "A1120", "PR_SS", 7],
    ["A1140", "A1070", "PR_FS", 0],
  ];
  const t = (name: string, fields: string[], rows: Cell[][]) => [`%T\t${name}`, `%F\t${fields.join("\t")}`, ...rows.map((r) => `%R\t${r.map((c) => c ?? "").join("\t")}`)];
  const taskFields = ["task_id", "proj_id", "wbs_id", "clndr_id", "status_code", "task_type", "duration_type", "task_code", "task_name", "remain_drtn_hr_cnt", "target_drtn_hr_cnt", "early_start_date", "early_end_date", "target_start_date", "target_end_date"];
  const end = (a: Act) => day(a.start + Math.max(0, a.days - 1));
  const lines = [
    "ERMHDR\t20.12\t2026-08-24\tProject\tplanner\tplanner\tdbxDatabaseNoName\tProject Management\tINR",
    ...t("UDFTYPE", ["udf_type_id", "table_name", "udf_type_name", "udf_type_label", "logical_data_type"], [
      [9101, "TASK", "user_field_1", "Location", "FT_TEXT"],
      [9102, "TASK", "user_field_2", "BOQ items", "FT_TEXT"],
    ]),
    ...t("PROJECT", ["proj_id", "proj_short_name", "clndr_id", "plan_start_date", "scd_end_date", "last_recalc_date"], [[4401, "NR-P6", 98, p6(day(0), false), p6(end(byCode.get("A1130")!), true), p6(day(0), false)]]),
    ...t("CALENDAR", ["clndr_id", "default_flag", "clndr_name", "proj_id", "clndr_type", "day_hr_cnt", "week_hr_cnt", "clndr_data"], [
      [
        98,
        "Y",
        "Site calendar - six day week",
        null,
        "CA_Base",
        8,
        48,
        // Monday to Saturday, 08:00 to 17:00 with an hour's break; one holiday, 2 October (Excel day 46297).
        `(0||CalendarData()((0||DaysOfWeek()((0||1()())${[2, 3, 4, 5, 6, 7].map((d) => `(0||${d}()((0||0(f|12:00|s|08:00)())(0||1(f|17:00|s|13:00)())))`).join("")}))(0||Exceptions()((0||0(d|46297)())))))`,
      ],
    ]),
    ...t("PROJWBS", ["wbs_id", "proj_id", "seq_num", "proj_node_flag", "wbs_short_name", "wbs_name", "parent_wbs_id"], [
      [5100, 4401, 0, "Y", "NR-P6", "Neelvana Residency", null],
      [5101, 4401, 1, "N", "SUB", "Substructure", 5100],
      [5102, 4401, 2, "N", "STR", "Tower 1 structure", 5100],
      [5103, 4401, 3, "N", "BLK", "Tower 1 blockwork and terrace", 5100],
    ]),
    ...t("ACTVTYPE", ["actv_code_type_id", "actv_short_len", "seq_num", "actv_code_type", "proj_id", "actv_code_type_scope"], [
      [811, 2, 1, "Tower", 4401, "AS_Project"],
      [812, 2, 2, "Floor", 4401, "AS_Project"],
    ]),
    ...t(
      "TASK",
      taskFields,
      acts.map((a) => [a.id, 4401, a.wbs, 98, "TK_NotStart", a.type ?? "TT_Task", "DT_FixedDrtn", a.code, a.name, a.days * 8, a.days * 8, p6(day(a.start), false), p6(end(a), a.days > 0), p6(day(a.start), false), p6(end(a), a.days > 0)]),
    ),
    ...t("ACTVCODE", ["actv_code_id", "parent_actv_code_id", "actv_code_type_id", "actv_code_name", "short_name", "seq_num"], [
      [81101, null, 811, "Tower 1", "1", 1],
      ...[1, 2, 3, 4, 5].map((f) => [81200 + f, null, 812, `Floor ${f}`, `F${f}`, f] as Cell[]),
    ]),
    ...t(
      "TASKPRED",
      ["task_pred_id", "task_id", "pred_task_id", "proj_id", "pred_proj_id", "pred_type", "lag_hr_cnt"],
      links.map(([s, p, type, lag], i) => [i + 1, byCode.get(s)!.id, byCode.get(p)!.id, 4401, 4401, type, lag * 8]),
    ),
    ...t(
      "TASKACTV",
      ["task_id", "actv_code_type_id", "actv_code_id", "proj_id"],
      acts.flatMap((a) => (a.floor ? [[a.id, 811, 81101, 4401], [a.id, 812, 81200 + a.floor, 4401]] : a.location?.startsWith("Tower") ? [[a.id, 811, 81101, 4401]] : [])),
    ),
    ...t(
      "UDFVALUE",
      ["udf_type_id", "fk_id", "proj_id", "udf_text"],
      acts.flatMap((a) => [...(a.location ? [[9101, a.id, 4401, a.location]] : []), ...(a.boq ? [[9102, a.id, 4401, a.boq]] : [])] as Cell[][]),
    ),
    "%E",
    "",
  ];
  return lines.join("\r\n");
}

/** Writes `content` under `name` in a new temporary folder; returns its path. */
async function tempFile(name: string, content: string | Buffer) {
  const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), name);
  await writeFile(file, content);
  return file;
}

export const msProjectFile = (shiftDays: number) => tempFile(TAMARIND.scheduleFileName, msProjectXml(shiftDays));
export const primaveraFile = (shiftDays: number) => tempFile("Neelvana Residency P6 schedule.xer", primaveraXer(shiftDays));
export async function contractBoqFile() {
  return tempFile(TAMARIND.boqFileName, Buffer.from(await (await contractBoqWorkbook()).xlsx.writeBuffer()));
}

/** The committed copies, at the written dates, for testers and for reading. */
async function main() {
  const dir = path.join(__dirname, "../../docs/guides/files");
  await writeFile(path.join(dir, "tamarind-grove-programme.xml"), msProjectXml());
  await writeFile(path.join(dir, "neelvana-residency-p6.xer"), primaveraXer());
  await (await contractBoqWorkbook()).xlsx.writeFile(path.join(dir, "tamarind-grove-contract-boq.xlsx"));
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
