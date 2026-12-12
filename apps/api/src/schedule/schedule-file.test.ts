import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readScheduleFile } from "./schedule-file";

function workbook(aoa: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), "Programme");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("schedule file: Excel", () => {
  it("finds the header under title rows and reads activities, hierarchy, links and dependencies", async () => {
    const file = workbook([
      ["Construction programme - Tower 1"],
      [],
      ["WBS", "Activity name", "Start", "Finish", "Predecessors", "Location", "BOQ items", "Responsible"],
      ["1", "Substructure", null, null, null, null, null, null],
      ["1.1", "Excavation", d("2026-10-01"), d("2026-10-20"), null, null, "1.1.a, 1.1.b", "Ravi"],
      ["1.2", "Footings", "21-10-2026", "10 Nov 2026", "1.1FS+2d", "Tower 1", "2.2", null],
      ["2", "Floor 1 slab", "2026-11-12", "2026-11-25", "1.2; 1.1SS", "Tower 1 > Floor 1", "2.2,2.3", null],
    ]);
    const r = await readScheduleFile(file);
    expect(r.format).toBe("excel");
    expect(r.headerRow).toBe(2);
    expect(r.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(r.activities.map((a) => [a.wbs, a.parentWbs, a.isSummary, a.start, a.finish])).toEqual([
      ["1", null, true, "2026-10-01", "2026-11-10"],
      ["1.1", "1", false, "2026-10-01", "2026-10-20"],
      ["1.2", "1", false, "2026-10-21", "2026-11-10"],
      ["2", null, false, "2026-11-12", "2026-11-25"],
    ]);
    const [, exc, foot, slab] = r.activities;
    expect(exc!.itemCodes).toEqual(["1.1.a", "1.1.b"]);
    expect(exc!.owner).toBe("Ravi");
    expect(foot!.location).toBe("Tower 1");
    expect(foot!.predecessors).toEqual([{ wbs: "1.1", kind: "fs", lagDays: 2 }]);
    expect(slab!.predecessors).toEqual([
      { wbs: "1.2", kind: "fs", lagDays: 0 },
      { wbs: "1.1", kind: "ss", lagDays: 0 },
    ]);
  });

  it("reports row errors and warnings without stopping at the first one", async () => {
    const file = workbook([
      ["ID", "Task Name", "Start", "Finish", "Duration", "Predecessors"],
      ["1", "Mobilisation", "01-10-2026", null, "10 days", null],
      ["2", "Backwards", "20-10-2026", "10-10-2026", null, "1"],
      ["2", "Duplicate code", "20-10-2026", "25-10-2026", null, null],
      ["3", "No dates", null, null, null, "9FS"],
      ["4", "Bad date", "31-02-2026", "05-03-2026", null, null],
    ]);
    const r = await readScheduleFile(file);
    expect(r.activities.find((a) => a.wbs === "1")).toMatchObject({ start: "2026-10-01", finish: "2026-10-10" });
    expect(r.issues).toEqual([
      { row: 3, level: "error", message: "Activity 2 finishes before it starts" },
      { row: 4, level: "error", message: "WBS 2 appears more than once" },
      { row: 5, level: "error", message: "Activity 3 needs a start and a finish date" },
      { row: 5, level: "warning", message: "Predecessor 9 of 3 is not in the file; the link is skipped" },
      { row: 6, level: "error", message: 'Cannot read start date "31-02-2026". Use a date like 21-10-2026.' },
      { row: 6, level: "error", message: "Activity 4 needs a start and a finish date" },
    ]);
  });

  it("refuses dependency loops, which the schedule calculation cannot order", async () => {
    const file = workbook([
      ["WBS", "Activity", "Start", "Finish", "Predecessors"],
      ["1", "Shuttering", "01-10-2026", "05-10-2026", "3"],
      ["2", "Steel", "06-10-2026", "10-10-2026", "1"],
      ["3", "Concrete", "11-10-2026", "12-10-2026", "2SS+1d"],
      ["4", "Curing", "13-10-2026", "20-10-2026", "3"],
    ]);
    const r = await readScheduleFile(file);
    expect(r.issues).toEqual([{ row: 2, level: "error", message: "Activities 1, 2, 3 depend on each other in a loop. Remove one of their links." }]);
  });

  it("reads numeric text dates month first when told, and keeps the text each date was read from", async () => {
    const file = workbook([
      ["WBS", "Activity name", "Start", "Finish"],
      ["1", "Excavation", "10/21/2026", "11/3/26"],
      ["2", "Footings", d("2026-11-04"), "Nov 20, 2026"],
      ["3", "Day first", "21/10/2026", "2026-11-25"],
    ]);
    const r = await readScheduleFile(file, { dateOrder: "month_first" });
    expect(r.activities.map((a) => [a.wbs, a.start, a.startText, a.finish, a.finishText])).toEqual([
      ["1", "2026-10-21", "10/21/2026", "2026-11-03", "11/3/26"],
      ["2", "2026-11-04", null, "2026-11-20", "Nov 20, 2026"],
      ["3", null, "21/10/2026", "2026-11-25", null],
    ]);
    expect(r.issues).toContainEqual({ row: 4, level: "error", message: 'Cannot read start date "21/10/2026". Use a date like 10-21-2026.' });
    // The same text reads day first by default.
    const dayFirst = await readScheduleFile(file);
    expect(dayFirst.activities[0]).toMatchObject({ start: null, finish: "2026-03-11" });
    expect(dayFirst.activities[2]).toMatchObject({ start: "2026-10-21" });
  });

  it("asks for the columns it cannot find", async () => {
    const r = await readScheduleFile(workbook([["Item", "Start", "Finish"], ["x", "01-10-2026", "02-10-2026"]]), { headerRow: 0, mapping: { start: 1, finish: 2 } });
    expect(r.issues).toEqual([{ row: 1, level: "error", message: "Choose the column for: wbs, name" }]);
  });
});

describe("schedule file: MS Project XML", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Road programme</Name>
  <ExtendedAttributes>
    <ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Location</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743734</FieldID><FieldName>Text2</FieldName><Alias>BOQ items</Alias></ExtendedAttribute>
  </ExtendedAttributes>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Road programme</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
    <Task><UID>1</UID><ID>1</ID><Name>Stretch 1</Name><WBS>1</WBS><OutlineLevel>1</OutlineLevel><Summary>1</Summary>
      <Start>2026-10-01T08:00:00</Start><Finish>2026-12-20T17:00:00</Finish></Task>
    <Task><UID>2</UID><ID>2</ID><Name>GSB 0+000 to 2+500</Name><WBS>1.1</WBS><OutlineLevel>2</OutlineLevel><Summary>0</Summary>
      <Start>2026-10-01T08:00:00</Start><Finish>2026-11-10T17:00:00</Finish>
      <ExtendedAttribute><FieldID>188743731</FieldID><Value>P1-ST1</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743734</FieldID><Value>B1</Value></ExtendedAttribute>
    </Task>
    <Task><UID>3</UID><ID>3</ID><Name>WMM 0+000 to 2+500</Name><WBS>1.2</WBS><OutlineLevel>2</OutlineLevel><Summary>0</Summary>
      <Start>2026-10-20T08:00:00</Start><Finish>2026-12-20T17:00:00</Finish>
      <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>3</Type><LinkLag>4800</LinkLag></PredecessorLink>
    </Task>
  </Tasks>
  <Resources><Resource><UID>1</UID><Name>Mahesh Gowda</Name></Resource></Resources>
  <Assignments><Assignment><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID></Assignment></Assignments>
</Project>`;

  it("reads tasks, outline, links, owner and custom location and BOQ fields", async () => {
    const r = await readScheduleFile(Buffer.from(xml));
    expect(r.format).toBe("msproject");
    expect(r.issues).toEqual([]);
    expect(r.activities.map((a) => [a.wbs, a.parentWbs, a.isSummary, a.start, a.finish, a.externalId])).toEqual([
      ["1", null, true, "2026-10-01", "2026-12-20", "1"],
      ["1.1", "1", false, "2026-10-01", "2026-11-10", "2"],
      ["1.2", "1", false, "2026-10-20", "2026-12-20", "3"],
    ]);
    expect(r.activities[1]).toMatchObject({ location: "P1-ST1", itemCodes: ["B1"], owner: "Mahesh Gowda" });
    expect(r.activities[2]!.predecessors).toEqual([{ wbs: "1.1", kind: "ss", lagDays: 1 }]);
  });

  it("rejects XML that is not an MS Project schedule", async () => {
    await expect(readScheduleFile(Buffer.from('<?xml version="1.0"?><Other/>'))).rejects.toThrow(/not an MS Project schedule/);
  });
});
