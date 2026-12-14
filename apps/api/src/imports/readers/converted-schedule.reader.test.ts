import type { ScheduleDocument, ScheduleProject } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { ConvertedScheduleReader } from "./converted-schedule.reader";
import { ScheduleConversionError, type ScheduleConverterClient } from "./schedule-converter.client";

const empty = { calendars: [], wbs: [], relationships: [], activityCodes: [], udfDefinitions: [], resources: [], assignments: [], baselines: [] };
const project = (id: string, name: string, activityId: string): ScheduleProject => ({
  ...empty,
  id,
  code: `P${id}`,
  name,
  activities: [{ id: "1", activityId, name: "Survey", summary: false, milestone: false, start: "2027-03-01T08:00", finish: "2027-03-02T17:00" }],
});
const docOf = (format: ScheduleDocument["source"]["format"], projects: ScheduleProject[]): ScheduleDocument => ({ version: 1, source: { format, fileName: "f" }, projects, warnings: [] });

/** A converter that answers `doc` and remembers what it was asked. */
function converter(answer: ScheduleDocument | Error) {
  const calls: string[] = [];
  const client = {
    convert: async (_bytes: Buffer, fileName: string) => {
      calls.push(fileName);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as ScheduleConverterClient;
  return { client, calls };
}

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]);
const XER = Buffer.from("ERMHDR\t19.12\t2027-01-04\tProject\tadmin\n%T\tPROJECT\n");
const PMXML = Buffer.from('\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<APIBusinessObjects xmlns="http://xmlns.oracle.com/Primavera/P6/V19.12/API/BusinessObjects"><Project/></APIBusinessObjects>');
const MPX = Buffer.from("MPX,Microsoft Project for Windows,4.0,ANSI\r\n");

/** Converts a file with the reader's prepare step, as the engine's reading job does, then opens what it kept. */
const read = async (reader: ConvertedScheduleReader, bytes: Buffer, name: string, maxRows = 100) => reader.open(await reader.prepare({ name, bytes }), { maxRows });

describe("Converted schedule reader", () => {
  it("takes MPP, XER, P6 XML and MPX files by their first bytes, for activities only, and leaves Excel and MS Project XML to their readers", () => {
    const { client } = converter(docOf("xer", [project("1", "One", "A1")]));
    const reader = new ConvertedScheduleReader(client);
    expect(reader.entities).toEqual(["activity"]);
    expect(reader.extensions).toEqual([".mpp", ".xer", ".mpx"]);
    expect(reader.accepts({ name: "plan.mpp", bytes: OLE })).toBe(true);
    expect(reader.accepts({ name: "plan.xls", bytes: OLE })).toBe(false);
    expect(reader.accepts({ name: "plan.xer", bytes: XER })).toBe(true);
    expect(reader.accepts({ name: "plan.xml", bytes: PMXML })).toBe(true);
    expect(reader.accepts({ name: "plan.mpx", bytes: MPX })).toBe(true);
    expect(reader.accepts({ name: "plan.xml", bytes: Buffer.from('<?xml version="1.0"?><Project xmlns="http://schemas.microsoft.com/project"/>') })).toBe(false);
    expect(reader.accepts({ name: "plan.xlsx", bytes: Buffer.from("PK\u0003\u0004rest") })).toBe(false);
  });

  it("converts the file and gives the activity table of the builder, one sheet named Tasks for a file of one project", async () => {
    const { client, calls } = converter(docOf("xer", [project("7", "Plant", "A1000")]));
    const book = await read(new ConvertedScheduleReader(client), XER, "plant.xer");
    expect(calls).toEqual(["schedule.xer"]);
    expect(book.sheets).toEqual(["Tasks"]);
    expect(book.table("Tasks").rows).toEqual([
      ["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Activity ID"],
      ["1", "A1000", "Survey", "2027-03-01", "2027-03-02", null, null, "A1000"],
    ]);
    expect(() => book.table("Other")).toThrow('The file has no sheet "Other".');
  });

  it("offers one sheet per project of a file with several, so the import asks which project to read", async () => {
    const { client } = converter(docOf("pmxml", [project("1", "Plant", "A1"), project("2", "Pump house", "B1")]));
    const book = await read(new ConvertedScheduleReader(client), PMXML, "plant.xml");
    expect(book.sheets).toEqual(["P1 Plant", "P2 Pump house"]);
    expect(book.table("P2 Pump house").rows[1]![1]).toBe("B1");
  });

  it("converts in its prepare step only: opening the kept document asks the converter nothing, and anything else is refused", async () => {
    const { client, calls } = converter(docOf("mpp", [project("1", "Plant", "A1")]));
    const reader = new ConvertedScheduleReader(client);
    const kept = await reader.prepare({ name: "plan.mpp", bytes: OLE });
    await reader.open(kept, { maxRows: 100 });
    await reader.open(kept, { maxRows: 100 });
    await reader.prepare({ name: "plan.mpx", bytes: MPX });
    expect(calls).toEqual(["schedule.mpp", "schedule.mpx"]);
    await expect(reader.open(XER, { maxRows: 100 })).rejects.toThrow("This file has not been converted; upload it again.");
  });

  it("passes on the converter's failure, and caps the rows", async () => {
    const refused = new ScheduleConversionError("The file could not be read.", false, 422);
    await expect(read(new ConvertedScheduleReader(converter(refused).client), XER, "plant.xer")).rejects.toBe(refused);
    const big = await read(new ConvertedScheduleReader(converter(docOf("xer", [project("1", "Plant", "A1")])).client), XER, "plant.xer", 0);
    expect(() => big.table("Tasks")).toThrow("The schedule has more than 0 tasks. Split the file and import the parts one after another.");
  });
});
