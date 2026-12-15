import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseScheduleDocument } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { scheduleConverterConfig } from "../src/env";
import { MsProjectReader } from "../src/imports/readers/msproject.reader";
import { scheduleDocumentToActivityTable, scheduleSheets } from "../src/imports/readers/schedule-activity-table";
import { ScheduleConverterClient } from "../src/imports/readers/schedule-converter.client";

const samples = path.join(__dirname, "../../../docs/samples");
const guideFiles = path.join(__dirname, "../../../docs/guides/files");
const fixtures = path.join(__dirname, "fixtures");
const live = !!process.env.SCHEDULE_CONVERTER_URL;

/**
 * The real schedule converter (ADR 0025), when SCHEDULE_CONVERTER_URL names one (`docker compose up -d` runs it on
 * port 9095): skipped otherwise, so `npm test` needs no Java.
 */
describe.skipIf(!live)("schedule converter service", () => {
  const client = () => new ScheduleConverterClient(scheduleConverterConfig());

  it("answers its health check", async () => {
    expect(await client().health()).toBe(true);
  });

  it("converts the sample road schedule (MS Project XML) to the same activities as the API's own reader", async () => {
    const bytes = readFileSync(path.join(guideFiles, "sample-road-schedule.xml"));
    const doc = await client().convert(bytes, "sample-road-schedule.xml");
    const viaConverter = scheduleDocumentToActivityTable(doc);
    const own = (await new MsProjectReader().open(bytes, { maxRows: 10_000 })).table("Tasks");
    const columns = ["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors"];
    const pick = (t: { rows: unknown[][] }) => t.rows.slice(1).map((r) => columns.map((c) => r[t.rows[0]!.indexOf(c)]));
    expect(pick(viaConverter)).toEqual(pick(own));
  });

  it.skipIf(!existsSync(path.join(samples, "project.mpp")))("converts the sample MS Project file: 167 tasks", async () => {
    const doc = await client().convert(readFileSync(path.join(samples, "project.mpp")), "project.mpp");
    expect(doc.projects[0]!.activities.filter((a) => a.id !== "0")).toHaveLength(167);
    expect(scheduleDocumentToActivityTable(doc).rows.length).toBeGreaterThan(1);
  });
});

/** The converter's committed outputs (plan A1), read by the builder without Java. */
describe("committed schedule documents of the converter", () => {
  for (const name of ["project-from-mpp.json", "p6-sample.json"]) {
    it.skipIf(!existsSync(path.join(fixtures, name)))(`${name} follows the contract and gives an activity table for each project`, () => {
      const doc = parseScheduleDocument(JSON.parse(readFileSync(path.join(fixtures, name), "utf8")));
      for (const s of scheduleSheets(doc)) {
        const t = scheduleDocumentToActivityTable(doc, s.projectId);
        // Activities, and the P6 WBS nodes above them as summary rows ("WBS:<id>").
        const activityRows = t.rows.slice(1).filter((r) => !String(r[1]).startsWith("WBS:"));
        expect(activityRows.length).toBeLessThanOrEqual(s.activities);
        const keys = t.rows.slice(1).map((r) => String(r[1]).toLowerCase());
        // Every activity has its own code, so nothing collides on the business key.
        expect(new Set(keys).size).toBe(keys.length);
      }
    });
  }
});
