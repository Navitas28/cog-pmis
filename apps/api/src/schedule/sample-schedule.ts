/**
 * Sample schedules shaped like real programmes, matching the sample BOQs and the location trees built in the
 * demo flow (Main site > Block A > Tower 1 > Floor 1..5 for buildings; a 10 km road split into 2.5 km stretches).
 * Building: Excel with a title row, summary rows, day-first dates, MS Project style predecessors and link columns.
 * Road: MS Project XML with custom fields "Location" (Text1) and "BOQ items" (Text2).
 * Run `npx tsx src/schedule/sample-schedule.ts` to write them to docs/guides/files, where the tester guides
 * and the e2e tests take them.
 */
import ExcelJS from "exceljs";

const DAY = 86_400_000;
const at = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY);
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;

export const SAMPLE_BUILDING_FLOORS = 5;

interface Row {
  wbs: string;
  name: string;
  start?: Date;
  finish?: Date;
  pred?: string;
  location?: string;
  items?: string;
  owner?: string;
}

export function sampleBuildingRows(start = "2026-09-01"): Row[] {
  const rows: Row[] = [
    { wbs: "1", name: "Site works and foundations" },
    { wbs: "1.1", name: "Excavation and filling", start: at(start, 0), finish: at(start, 29), items: "1.1, 1.2", owner: "Sandeep Kulkarni" },
    { wbs: "1.2", name: "PCC below footings", start: at(start, 25), finish: at(start, 40), pred: "1.1FS-5d", items: "2.1", owner: "Sandeep Kulkarni" },
  ];
  const phases = [
    { wbs: "2", name: "Structure", items: "2.2, 2.3", offset: 42, dur: 14 },
    { wbs: "3", name: "Blockwork", items: "3.1, 3.2", offset: 84, dur: 18 },
    { wbs: "4", name: "Finishes", items: "4.1, 4.2, 4.3", offset: 126, dur: 20 },
  ];
  for (const ph of phases) {
    rows.push({ wbs: ph.wbs, name: `Tower 1 ${ph.name.toLowerCase()}` });
    for (let f = 1; f <= SAMPLE_BUILDING_FLOORS; f++) {
      const s = at(start, ph.offset + (f - 1) * 14);
      const pred = [f > 1 ? `${ph.wbs}.${f - 1}` : ph.wbs === "2" ? "1.2" : null, ph.wbs !== "2" ? `${Number(ph.wbs) - 1}.${f}FS+14d` : null].filter(Boolean).join(", ");
      rows.push({
        wbs: `${ph.wbs}.${f}`,
        name: `Floor ${f} ${ph.name.toLowerCase()}`,
        start: s,
        finish: at(s.toISOString().slice(0, 10), ph.dur - 1),
        pred,
        location: `Tower 1 > Floor ${f}`,
        items: ph.items,
        owner: "Manoj Pillai",
      });
    }
  }
  return rows;
}

export async function buildSampleBuildingSchedule(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Programme");
  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = "CONSTRUCTION PROGRAMME - NEELVANA RESIDENCY, TOWER 1 (Rev 1)";
  ws.addRow([]);
  ws.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "Location", "BOQ items", "Responsible"]);
  for (const r of sampleBuildingRows()) {
    // Dates as day-first text, the way many site planners type them.
    ws.addRow([r.wbs, r.name, r.start ? dmy(r.start) : null, r.finish ? dmy(r.finish) : null, r.pred ?? null, r.location ?? null, r.items ?? null, r.owner ?? null]);
  }
  ws.getColumn(2).width = 36;
  ws.getColumn(6).width = 22;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function sampleRoadRows(start = "2026-08-15"): Row[] {
  const rows: Row[] = [{ wbs: "1", name: "Clearing and grubbing", start: at(start, 0), finish: at(start, 30), items: "A1", location: "P1", owner: "Prakash Hiremath" }];
  const layers = [
    { name: "Embankment and subgrade", items: "A2, A3", offset: 10, dur: 60 },
    { name: "GSB", items: "B1", offset: 45, dur: 40 },
    { name: "WMM", items: "B2", offset: 70, dur: 40 },
    { name: "DBM", items: "B3", offset: 100, dur: 30 },
    { name: "BC", items: "B4", offset: 125, dur: 25 },
  ];
  for (let k = 0; k < 4; k++) {
    const w = String(k + 2);
    const from = k * 2.5;
    const label = `${from.toFixed(3).replace(".", "+")} to ${(from + 2.5).toFixed(3).replace(".", "+")}`;
    rows.push({ wbs: w, name: `Stretch ${label}` });
    layers.forEach((l, i) => {
      const s = at(start, l.offset + k * 30);
      rows.push({ wbs: `${w}.${i + 1}`, name: `${l.name} ${label}`, start: s, finish: at(s.toISOString().slice(0, 10), l.dur), pred: i > 0 ? `${w}.${i}SS+20d` : undefined, location: `P1-ST${k + 1}`, items: l.items, owner: "Prakash Hiremath" });
    });
  }
  rows.push({ wbs: "6", name: "Cross drainage works", start: at(start, 20), finish: at(start, 200), items: "C1, C2", owner: "Bhoomika Earthmovers" });
  return rows;
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildSampleRoadScheduleXml(): Buffer {
  const rows = sampleRoadRows();
  const uid = new Map(rows.map((r, i) => [r.wbs, i + 1]));
  const owners = [...new Set(rows.map((r) => r.owner).filter((o): o is string => !!o))];
  const isSummary = (r: Row) => rows.some((k) => k.wbs.startsWith(`${r.wbs}.`));
  const span = (r: Row) => {
    const kids = rows.filter((k) => k.wbs.startsWith(`${r.wbs}.`) && k.start);
    return { start: new Date(Math.min(...kids.map((k) => k.start!.getTime()))), finish: new Date(Math.max(...kids.map((k) => k.finish!.getTime()))) };
  };
  const dt = (d: Date, time: string) => `${d.toISOString().slice(0, 10)}T${time}`;
  const tasks = rows.map((r) => {
    const summary = isSummary(r);
    const { start, finish } = summary ? span(r) : { start: r.start!, finish: r.finish! };
    const preds = (r.pred ?? "")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const m = /^([\d.]+)(FS|SS|FF|SF)?(?:\+(\d+)d)?$/.exec(p)!;
        const type = { FF: 0, FS: 1, SF: 2, SS: 3 }[m[2] ?? "FS"];
        return `<PredecessorLink><PredecessorUID>${uid.get(m[1]!)}</PredecessorUID><Type>${type}</Type><LinkLag>${Number(m[3] ?? 0) * 4800}</LinkLag><LagFormat>7</LagFormat></PredecessorLink>`;
      })
      .join("");
    const ext = [r.location ? `<ExtendedAttribute><FieldID>188743731</FieldID><Value>${xmlEscape(r.location)}</Value></ExtendedAttribute>` : "", r.items ? `<ExtendedAttribute><FieldID>188743734</FieldID><Value>${xmlEscape(r.items)}</Value></ExtendedAttribute>` : ""].join("");
    return `    <Task><UID>${uid.get(r.wbs)}</UID><ID>${uid.get(r.wbs)}</ID><Name>${xmlEscape(r.name)}</Name><WBS>${r.wbs}</WBS><OutlineNumber>${r.wbs}</OutlineNumber><OutlineLevel>${r.wbs.split(".").length}</OutlineLevel><Summary>${summary ? 1 : 0}</Summary><Start>${dt(start, "08:00:00")}</Start><Finish>${dt(finish, "17:00:00")}</Finish>${preds}${ext}</Task>`;
  });
  const assignments = rows
    .filter((r) => r.owner && !isSummary(r))
    .map((r, i) => `    <Assignment><UID>${i + 1}</UID><TaskUID>${uid.get(r.wbs)}</TaskUID><ResourceUID>${owners.indexOf(r.owner!) + 1}</ResourceUID></Assignment>`);
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <SaveVersion>14</SaveVersion>
  <Name>Hosakere Bypass programme.xml</Name>
  <Title>Hosakere Bypass, km 0 to 10</Title>
  <ExtendedAttributes>
    <ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Location</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743734</FieldID><FieldName>Text2</FieldName><Alias>BOQ items</Alias></ExtendedAttribute>
  </ExtendedAttributes>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Hosakere Bypass programme</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
${tasks.join("\n")}
  </Tasks>
  <Resources>
${owners.map((o, i) => `    <Resource><UID>${i + 1}</UID><ID>${i + 1}</ID><Name>${xmlEscape(o)}</Name></Resource>`).join("\n")}
  </Resources>
  <Assignments>
${assignments.join("\n")}
  </Assignments>
</Project>
`;
  return Buffer.from(xml, "utf8");
}

if (require.main === module) {
  void (async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = path.join(__dirname, "../../../../docs/guides/files");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "sample-building-schedule.xlsx"), await buildSampleBuildingSchedule());
    fs.writeFileSync(path.join(dir, "sample-road-schedule.xml"), buildSampleRoadScheduleXml());
    console.log(`Written to ${dir}`);
  })();
}
