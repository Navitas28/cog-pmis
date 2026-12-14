import ExcelJS from "exceljs";
import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, dryRunImport, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Activity = { id: string; wbs: string; name: string; depth: number; isSummary: boolean; plannedStart: string | null; plannedFinish: string | null; owner: string | null; predecessors: string[]; linkCount: number };

/** An Excel file with one sheet of rows. */
async function xlsx(rows: (string | number | Date | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Programme");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The body of a file download. */
const binary = (r: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on("data", (c: Buffer) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};

const unique = Date.now().toString(36).toUpperCase();

/**
 * Schedule activities through the import engine (backlog F1c, domain model 11 and 20.2, ADR 0021): every behaviour of
 * the old schedule importer (Excel and MS Project XML, outline and summaries, predecessors with types and lags,
 * durations, links to BOQ work by location and items), plus re-import by WBS code, export and revert.
 */
describe("activity import", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let projectId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const list = async () => (await pm.get(url("/activities")).expect(200)).body as Activity[];
  const byWbs = async () => new Map((await list()).map((a) => [a.wbs, a]));

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: `AI-${unique}`, name: "Activity import", vertical: "building", startDate: "2026-09-01", endDate: "2027-06-30" }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  let first: { id: string };
  it("imports an Excel programme: title rows, real and text dates, durations, outline, predecessors and owners", async () => {
    const file = await xlsx([
      ["Construction programme"],
      [],
      ["WBS", "Task name", "Start", "Finish", "Duration", "Predecessors", "Responsible"],
      ["1", "Substructure", null, null, null, null, null],
      ["1.1", "Excavation", new Date("2026-10-01T00:00:00Z"), new Date("2026-10-20T00:00:00Z"), null, null, "Ravi"],
      ["1.2", "Footings", "21-10-2026", null, "3w", "1.1FS+2d", null],
      ["2", "Floor 1 slab", "Nov 12, 2026", "25 Nov 2026", null, "1.2; 1.1SS, 9", "Suresh"],
    ]);
    const check = await dryRunImport(pm, url("/imports/activity"), file, "programme.xlsx");
    expect(check.analysis.mapping).toEqual({ wbs: 0, name: 1, plannedStart: 2, plannedFinish: 3, duration: 4, predecessors: 5, owner: 6 });
    expect(check.batch.counts).toEqual({ create: 4, update: 0, skip: 0, error: 0 });
    expect(check.batch.warnings).toEqual(["Row 7: predecessor 9 of 2 is neither in the file nor in the schedule; the link is skipped."]);
    expect(check.rows.find((r) => r.businessKey === "1.2")!.values).toMatchObject({ plannedStart: "2026-10-21", plannedFinish: "2026-11-10", duration: "21", predecessors: "1.1FS+2d" });

    first = (await pm.post(`/api/v1/imports/batches/${check.id}/commit`).expect(200)).body;
    const acts = await list();
    expect(acts.map((a) => [a.wbs, a.depth, a.isSummary, a.plannedStart, a.plannedFinish, a.owner, a.predecessors])).toEqual([
      ["1", 0, true, "2026-10-01", "2026-11-10", null, []],
      ["1.1", 1, false, "2026-10-01", "2026-10-20", "Ravi", []],
      ["1.2", 1, false, "2026-10-21", "2026-11-10", null, ["1.1FS+2d"]],
      ["2", 0, false, "2026-11-12", "2026-11-25", "Suresh", ["1.1SS", "1.2"]],
    ]);
  });

  let second: { id: string; counts: Record<string, number> };
  it("re-imports by WBS code: only changed cells update, new codes are added under saved parents, unchanged rows are skipped", async () => {
    const file = await xlsx([
      ["WBS", "Activity", "Start", "Finish", "Predecessors"],
      ["1.1", "Excavation", "2026-10-01", "2026-10-20", null],
      ["1.2", "Footings and plinth", "2026-10-21", "2026-11-15", "1.1FS+2d"],
      ["1.3", "Backfilling", "2026-11-16", "2026-11-20", "1.2"],
      ["2", "Floor 1 slab", "2026-11-12", "2026-11-25", "1.3, 1.1SS"],
    ]);
    const check = await dryRunImport(pm, url("/imports/activity"), file);
    expect(check.batch.counts).toEqual({ create: 1, update: 2, skip: 1, error: 0 });
    expect(check.rows.find((r) => r.businessKey === "1.2")).toMatchObject({ action: "update", before: { name: "Footings", plannedFinish: "2026-11-10" } });
    expect(check.rows.find((r) => r.businessKey === "2")).toMatchObject({ action: "update", before: { predecessors: "1.1SS, 1.2" } });
    second = (await pm.post(`/api/v1/imports/batches/${check.id}/commit`).expect(200)).body;

    const acts = await byWbs();
    expect(acts.size).toBe(4 + 1);
    expect(acts.get("1.3")).toMatchObject({ depth: 1, predecessors: ["1.2"] });
    // The summary follows its activities, and the owner the file does not give stays.
    expect(acts.get("1")).toMatchObject({ plannedStart: "2026-10-01", plannedFinish: "2026-11-20" });
    expect(acts.get("2")).toMatchObject({ owner: "Suresh", predecessors: ["1.1SS", "1.3"] });
  });

  it("exports the schedule, and the export imports again without changes", async () => {
    const res = await pm.get(url("/activities/export")).buffer(true).parse(binary).expect(200);
    const again = await importThroughEngine(pm, url("/imports/activity"), res.body as Buffer, "export.xlsx");
    expect(again.counts).toEqual({ create: 0, update: 0, skip: 5, error: 0 });
  });

  it("reverts the update batch, restoring names, dates and predecessors, and refuses a batch changed since", async () => {
    // A later edit of a record the batch wrote blocks the revert.
    await db.query(`update activities set name = 'Edited' where project_id = $1 and wbs = '1.2'`, [projectId]);
    const refused = await pm.post(`/api/v1/imports/batches/${second.id}/revert`).expect(409);
    expect(refused.body.message).toBe("This import cannot be reverted: 1.2 was changed after it.");
    await db.query(`update activities set name = 'Footings and plinth' where project_id = $1 and wbs = '1.2'`, [projectId]);

    // The export batch changed nothing, so the update batch is the latest that wrote.
    await pm.post(`/api/v1/imports/batches/${second.id}/revert`).expect(200);
    const acts = await byWbs();
    expect([...acts.keys()]).toEqual(["1", "1.1", "1.2", "2"]);
    expect(acts.get("1.2")).toMatchObject({ name: "Footings", plannedFinish: "2026-11-10" });
    expect(acts.get("2")!.predecessors).toEqual(["1.1SS", "1.2"]);
    expect(acts.get("1")!.plannedFinish).toBe("2026-11-10");
  });

  it("refuses to revert activities it created once their dates were changed, and names them", async () => {
    await db.query(`update activities set planned_finish = '2026-10-22' where project_id = $1 and wbs = '1.1'`, [projectId]);
    const refused = await pm.post(`/api/v1/imports/batches/${first.id}/revert`).expect(409);
    expect(refused.body.message).toBe("This import cannot be reverted: 1.1 was changed after it.");
    expect(await list()).toHaveLength(4);
    await db.query(`update activities set planned_finish = '2026-10-20' where project_id = $1 and wbs = '1.1'`, [projectId]);
  });

  it("refuses to revert activities that are in a baseline, and reverts them once they are not", async () => {
    const base = (await pm.post(url("/baselines")).send({ name: "Check" }).expect(201)).body;
    const refused = await pm.post(`/api/v1/imports/batches/${first.id}/revert`).expect(409);
    expect(refused.body.message).toBe('This import cannot be reverted: Activity 1 is in the baseline "Check".');
    await db.query(`delete from baselines where id = $1`, [base.id]);
    await pm.post(`/api/v1/imports/batches/${first.id}/revert`).expect(200);
    expect(await list()).toEqual([]);
  });

  it("does not import loops, finishes before starts or rows without dates, and imports the rest", async () => {
    const file = await xlsx([
      ["WBS", "Activity", "Start", "Finish", "Predecessors"],
      ["1", "Shuttering", "01-10-2026", "05-10-2026", "3"],
      ["2", "Steel", "06-10-2026", "10-10-2026", "1"],
      ["3", "Concrete", "11-10-2026", "12-10-2026", "2SS+1d"],
      ["4", "Curing", "13-10-2026", "20-10-2026", null],
      ["5", "Backwards", "20-10-2026", "10-10-2026", null],
      ["6", "No dates", null, null, null],
      ["4", "Duplicate", "13-10-2026", "20-10-2026", null],
      ["7", "Bad date", "31-02-2026", "05-03-2026", null],
    ]);
    const check = await dryRunImport(pm, url("/imports/activity"), file);
    expect(check.batch.counts).toEqual({ create: 1, update: 0, skip: 0, error: 7 });
    const loop = "Activities 1, 2, 3 depend on each other in a loop. Remove one of their links.";
    expect(check.rows.filter((r) => r.action === "error").map((r) => [r.rowNumber, r.issues.map((i) => [i.column, i.message])])).toEqual([
      [2, [[4, loop]]],
      [3, [[4, loop]]],
      [4, [[4, loop]]],
      [6, [[3, "Activity 5 finishes before it starts."]]],
      [7, [[2, "Activity 6 needs a start and a finish date."]]],
      [8, [[0, "Row 5 has the same wbs; each row must be different."]]],
      [9, [[2, 'Planned start "31-02-2026" is not a date. Use a date like 21-10-2026.']]],
    ]);
  });

  it("imports MS Project XML: tasks, outline, link types and lags, the first resource and the task id", async () => {
    const xml = (wmmFinish: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Programme</Name><OutlineLevel>0</OutlineLevel></Task>
    <Task><UID>10</UID><ID>1</ID><Name>Stretch 1</Name><WBS>S</WBS><OutlineLevel>1</OutlineLevel><Summary>1</Summary><Start>2026-10-01T08:00:00</Start><Finish>2026-12-20T17:00:00</Finish></Task>
    <Task><UID>11</UID><ID>2</ID><Name>GSB</Name><WBS>S.1</WBS><OutlineLevel>2</OutlineLevel><Start>2026-10-01T08:00:00</Start><Finish>2026-11-10T17:00:00</Finish></Task>
    <Task><UID>12</UID><ID>3</ID><Name>WMM</Name><WBS>S.2</WBS><OutlineLevel>2</OutlineLevel><Start>2026-10-20T08:00:00</Start><Finish>${wmmFinish}T17:00:00</Finish>
      <PredecessorLink><PredecessorUID>11</PredecessorUID><Type>3</Type><LinkLag>4800</LinkLag></PredecessorLink>
      <PredecessorLink><PredecessorUID>77</PredecessorUID><Type>1</Type></PredecessorLink>
    </Task>
    <Task><UID>13</UID><ID>4</ID><Name>DBM</Name><WBS>S.3</WBS><OutlineLevel>2</OutlineLevel><Start>2026-12-01T08:00:00</Start><Finish>2026-12-10T17:00:00</Finish>
      <PredecessorLink><PredecessorUID>12</PredecessorUID><Type>0</Type><LinkLag>-9600</LinkLag></PredecessorLink>
    </Task>
  </Tasks>
  <Resources><Resource><UID>1</UID><Name>Mahesh Gowda</Name></Resource></Resources>
  <Assignments><Assignment><TaskUID>11</TaskUID><ResourceUID>1</ResourceUID></Assignment></Assignments>
</Project>`;
    const check = await dryRunImport(pm, url("/imports/activity"), Buffer.from(xml("2026-12-20")), "programme.xml");
    expect(check.analysis).toMatchObject({ reader: "msproject", sheets: ["Tasks"], headerRow: 0 });
    expect(check.batch.counts).toEqual({ create: 4, update: 0, skip: 0, error: 0 });
    expect(check.batch.warnings).toEqual(["Row 4: predecessor UID 77 of S.2 is neither in the file nor in the schedule; the link is skipped."]);
    await pm.post(`/api/v1/imports/batches/${check.id}/commit`).expect(200);
    const acts = await byWbs();
    expect(acts.get("S")).toMatchObject({ isSummary: true, plannedStart: "2026-10-01", plannedFinish: "2026-12-20" });
    expect(acts.get("S.1")).toMatchObject({ owner: "Mahesh Gowda", depth: 1 });
    expect(acts.get("S.2")!.predecessors).toEqual(["S.1SS+1d"]);
    expect(acts.get("S.3")!.predecessors).toEqual(["S.2FF-2d"]);
    const ids = (await db.query(`select wbs, external_id from activities where project_id = $1 and wbs like 'S%' order by wbs`, [projectId])).rows;
    expect(ids).toEqual([
      { wbs: "S", external_id: "10" },
      { wbs: "S.1", external_id: "11" },
      { wbs: "S.2", external_id: "12" },
      { wbs: "S.3", external_id: "13" },
    ]);

    // The same file again changes nothing; a moved finish updates that task and its summary follows.
    expect((await importThroughEngine(pm, url("/imports/activity"), Buffer.from(xml("2026-12-20")), "programme.xml")).counts).toEqual({ create: 0, update: 0, skip: 4, error: 0 });
    const moved = await importThroughEngine(pm, url("/imports/activity"), Buffer.from(xml("2026-12-28")), "programme.xml");
    expect(moved.counts).toEqual({ create: 0, update: 2, skip: 2, error: 0 });
    expect((await byWbs()).get("S")!.plannedFinish).toBe("2026-12-28");
    await pm.post(`/api/v1/imports/batches/${moved.id}/revert`).expect(200);
    expect((await byWbs()).get("S")!.plannedFinish).toBe("2026-12-20");
  });
  it("reverts an import that put a summary above saved activities, which go back to the top level", async () => {
    await importThroughEngine(pm, url("/imports/activity"), await xlsx([["WBS", "Activity", "Start", "Finish"], ["Q.1", "Survey", "2027-01-04", "2027-01-08"]]));
    const parent = await importThroughEngine(pm, url("/imports/activity"), await xlsx([["WBS", "Activity"], ["Q", "Quarter works"]]));
    expect(parent.counts).toEqual({ create: 1, update: 0, skip: 0, error: 0 });
    expect((await byWbs()).get("Q.1")).toMatchObject({ depth: 1 });
    expect((await byWbs()).get("Q")).toMatchObject({ isSummary: true, plannedStart: "2027-01-04", plannedFinish: "2027-01-08" });
    await pm.post(`/api/v1/imports/batches/${parent.id}/revert`).expect(200);
    expect((await byWbs()).get("Q.1")).toMatchObject({ depth: 0 });
    expect((await byWbs()).has("Q")).toBe(false);
  });
});

/** Links to BOQ work, on the seeded building project: by location code or name path and item codes, kept weights, revert. */
describe("activity import links", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let projectId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const wbs = (s: string) => `Z${unique}${s}`;
  const activity = async (code: string) => (((await pm.get(url("/activities")).expect(200)).body as Activity[]).find((a) => a.wbs === code))!;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("links activities to the work a location and items name, keeps link weights, links work assigned since, and restores links on revert", async () => {
    const plan = (floor2: string, items2: string) =>
      xlsx([
        ["WBS", "Activity", "Start", "Finish", "Location", "BOQ items"],
        [wbs(""), "Tower 2 frame", null, null, "B1-T2", null],
        [wbs(".1"), "Floor 1 frame", "01-10-2026", "10-10-2026", "Tower 2 > Floor 1", "2.3, 2.4"],
        [wbs(".2"), "Floor 2 frame", "11-10-2026", "20-10-2026", floor2, items2],
      ]);
    const check = await dryRunImport(pm, url("/imports/activity"), await plan("b1-t2-f02", "2.3"));
    expect(check.batch.counts).toEqual({ create: 3, update: 0, skip: 0, error: 0 });
    expect(check.batch.warnings).toEqual([`Row 2: summary ${wbs("")} has location or BOQ item links; link the activities under it instead.`]);
    const created = (await pm.post(`/api/v1/imports/batches/${check.id}/commit`).expect(200)).body;
    expect((await activity(wbs(".1"))).linkCount).toBe(2);
    expect((await activity(wbs(".2"))).linkCount).toBe(1);
    expect((await activity(wbs(""))).linkCount).toBe(0);

    // A weight set on a link the file keeps survives the re-import that adds items, and the revert brings it back.
    const floor2 = await activity(wbs(".2"));
    const links = (await pm.get(url(`/activities/${floor2.id}/allocations`)).expect(200)).body;
    const kept = links.allocationIds[0];
    const weight = async () => (await db.query(`select weight::float as w from activity_allocations where activity_id = $1 and allocation_id = $2`, [floor2.id, kept])).rows[0]?.w;
    await db.query(`update activity_allocations set weight = 3 where activity_id = $1 and allocation_id = $2`, [floor2.id, kept]);
    const more = await importThroughEngine(pm, url("/imports/activity"), await plan("b1-t2-f02", "2.3, 2.4"));
    expect(more.counts).toEqual({ create: 0, update: 1, skip: 2, error: 0 });
    expect((await activity(wbs(".2"))).linkCount).toBe(2);
    expect(await weight()).toBe(3);
    await pm.post(`/api/v1/imports/batches/${more.id}/revert`).expect(200);
    expect((await activity(wbs(".2"))).linkCount).toBe(1);
    expect(await weight()).toBe(3);

    // Links set by hand are replaced by the work the file names when it is imported again.
    await pm.put(url(`/activities/${floor2.id}/allocations`)).send({ allocationIds: [] }).expect(200);
    const relinked = await importThroughEngine(pm, url("/imports/activity"), await plan("b1-t2-f02", "2.3"));
    expect(relinked.counts).toEqual({ create: 0, update: 1, skip: 2, error: 0 });
    expect((await activity(wbs(".2"))).linkCount).toBe(1);

    // Work assigned after an import is linked when the same file is imported again.
    const withExcavation = await plan("b1-t2-f02", "2.3, 1.1.1");
    await importThroughEngine(pm, url("/imports/activity"), withExcavation);
    expect((await activity(wbs(".2"))).linkCount).toBe(1);
    const item = (await db.query(`select id, tenant_id from boq_items where project_id = $1 and code = '1.1.1'`, [projectId])).rows[0];
    const node = (await db.query(`select id from location_nodes where project_id = $1 and code = 'B1-T2-F02'`, [projectId])).rows[0].id;
    const alloc = (await db.query(`insert into allocations (tenant_id, project_id, boq_item_id, location_node_id, quantity) values ($1, $2, $3, $4, 5) returning id`, [item.tenant_id, projectId, item.id, node])).rows[0].id;
    const assigned = await importThroughEngine(pm, url("/imports/activity"), withExcavation);
    expect(assigned.counts).toEqual({ create: 0, update: 1, skip: 2, error: 0 });
    expect((await activity(wbs(".2"))).linkCount).toBe(2);
    expect((await importThroughEngine(pm, url("/imports/activity"), withExcavation)).counts).toEqual({ create: 0, update: 0, skip: 3, error: 0 });

    // The later imports changed the BOQ items floor 2 names: deleting it would lose them.
    const changed = await pm.post(`/api/v1/imports/batches/${created.id}/revert`).expect(409);
    expect(changed.body.message).toBe(`This import cannot be reverted: ${wbs(".2")} was changed after it.`);
    // As the first import left it (the work linked since is the system's): floor 1 of tower 2 has progress, so the
    // activities linked to its work are used downstream.
    await db.query(`update activities set link_items = '2.3' where project_id = $1 and wbs = $2`, [projectId, wbs(".2")]);
    const refused = await pm.post(`/api/v1/imports/batches/${created.id}/revert`).expect(409);
    expect(refused.body.message).toBe(`This import cannot be reverted: Activity ${wbs(".1")} has progress recorded on its linked work.`);
    await db.query(`delete from activities where project_id = $1 and wbs like $2`, [projectId, `${wbs("")}%`]);
    await db.query(`delete from allocations where id = $1`, [alloc]);
  });

  it("finds a location by an ambiguous name path only with its code", async () => {
    const file = await xlsx([
      ["WBS", "Activity", "Start", "Finish", "Location", "BOQ items"],
      [wbs("A"), "Somewhere", "01-10-2026", "10-10-2026", "Floor 1", "2.3"],
    ]);
    const check = await dryRunImport(pm, url("/imports/activity"), file);
    expect(check.rows[0]!.issues[0]!.message).toMatch(/^Location "Floor 1" matches \d+ locations\. Use its code or a longer path\.$/);
  });
});
