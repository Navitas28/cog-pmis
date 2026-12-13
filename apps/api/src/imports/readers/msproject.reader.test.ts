import { describe, expect, it } from "vitest";
import { parseScheduleDocument } from "@pmis/shared";
import { MsProjectReader, parseMsProjectXml } from "./msproject.reader";

const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Road programme</Name>
  <ExtendedAttributes>
    <ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Location</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743734</FieldID><FieldName>Text2</FieldName><Alias>BOQ items</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743737</FieldID><FieldName>Text3</FieldName></ExtendedAttribute>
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
    <Task><UID>3</UID><ID>3</ID><Name>WMM 0+000 to 2+500</Name><OutlineNumber>1.2</OutlineNumber><OutlineLevel>2</OutlineLevel><Summary>0</Summary>
      <Start>2026-10-20T08:00:00</Start><Finish>2026-12-20T17:00:00</Finish>
      <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>3</Type><LinkLag>4800</LinkLag></PredecessorLink>
      <PredecessorLink><PredecessorUID>1</PredecessorUID><Type>1</Type><LinkLag>-9600</LinkLag></PredecessorLink>
      <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>0</Type></PredecessorLink>
      <PredecessorLink><PredecessorUID>99</PredecessorUID></PredecessorLink>
    </Task>
    <Task><UID>4</UID><ID>4</ID><IsNull>1</IsNull></Task>
  </Tasks>
  <Resources><Resource><UID>1</UID><Name>Mahesh Gowda</Name></Resource><Resource><UID>2</UID><Name>Second</Name></Resource></Resources>
  <Assignments>
    <Assignment><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID></Assignment>
    <Assignment><TaskUID>2</TaskUID><ResourceUID>2</ResourceUID></Assignment>
  </Assignments>
</Project>`;

const reader = new MsProjectReader();

describe("MS Project XML reader", () => {
  it("accepts XML files only, and only for activities", () => {
    expect(reader.entities).toEqual(["activity"]);
    expect(reader.accepts({ name: "p.xml", bytes: Buffer.from(`\uFEFF  ${xml}`) })).toBe(true);
    expect(reader.accepts({ name: "p.xml", bytes: Buffer.from("<Project><Tasks/></Project>") })).toBe(true);
    expect(reader.accepts({ name: "p.xlsx", bytes: Buffer.from("PK\u0003\u0004") })).toBe(false);
    // Primavera P6 XML is XML too, but goes to the schedule converter.
    expect(reader.accepts({ name: "p6.xml", bytes: Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<APIBusinessObjects xmlns="http://xmlns.oracle.com/Primavera/P6/V8.3/API/BusinessObjects">') })).toBe(false);
  });

  it("gives one table of tasks with MS Project's column names: outline, links with type and lag, first resource and custom fields by alias", async () => {
    const book = await reader.open(Buffer.from(xml), { maxRows: 100 });
    expect(book.sheets).toEqual(["Tasks"]);
    const t = book.table("Tasks");
    expect(t.rows).toEqual([
      ["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Location", "BOQ items", "Source fields"],
      ["1", "1", "Stretch 1", "2026-10-01", "2026-12-20", null, null, null, null, null],
      ["2", "1.1", "GSB 0+000 to 2+500", "2026-10-01", "2026-11-10", null, "Mahesh Gowda", "P1-ST1", "B1", '{"codes":{},"udfs":{"BOQ items":"B1","Location":"P1-ST1"}}'],
      ["3", "1.2", "WMM 0+000 to 2+500", "2026-10-20", "2026-12-20", "1.1SS+1d, 1FS-2d, 1.1FF, UID 99", null, null, null, null],
    ]);
    expect(t.texts).toEqual(t.rows);
  });

  it("reads the file into a schedule document that follows the contract: outline, calendars, durations and lags in hours, custom fields as UDFs", () => {
    const file = `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Towers.xml</Name><Title>Towers</Title><MinutesPerDay>600</MinutesPerDay><CalendarUID>1</CalendarUID><StatusDate>2026-10-05T17:00:00</StatusDate>
  <Calendars>
    <Calendar><UID>1</UID><Name>Six day week</Name><IsBaseCalendar>1</IsBaseCalendar>
      <WeekDays>
        <WeekDay><DayType>1</DayType><DayWorking>0</DayWorking></WeekDay>
        <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking><WorkingTimes><WorkingTime><FromTime>08:00:00</FromTime><ToTime>13:00:00</ToTime></WorkingTime><WorkingTime><FromTime>14:00:00</FromTime><ToTime>19:00:00</ToTime></WorkingTime></WorkingTimes></WeekDay>
        <WeekDay><DayType>0</DayType><DayWorking>0</DayWorking><TimePeriod><FromDate>2026-10-02T00:00:00</FromDate><ToDate>2026-10-02T23:59:00</ToDate></TimePeriod></WeekDay>
      </WeekDays>
      <Exceptions><Exception><Name>Diwali</Name><TimePeriod><FromDate>2026-11-08T00:00:00</FromDate><ToDate>2026-11-09T23:59:00</ToDate></TimePeriod><DayWorking>0</DayWorking></Exception></Exceptions>
    </Calendar>
  </Calendars>
  <ExtendedAttributes>
    <ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Tower</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743767</FieldID><FieldName>Number1</FieldName></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743752</FieldID><FieldName>Flag1</FieldName><Alias>Ready</Alias></ExtendedAttribute>
  </ExtendedAttributes>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Towers</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
    <Task><UID>5</UID><ID>1</ID><GUID>6A1B</GUID><Name>Excavation</Name><WBS>E</WBS><OutlineNumber>1</OutlineNumber><OutlineLevel>1</OutlineLevel><Summary>1</Summary><Start>2026-10-01T08:00:00</Start><Finish>2026-10-12T19:00:00</Finish></Task>
    <Task><UID>6</UID><ID>2</ID><Name>Tower A</Name><WBS>E.1</WBS><OutlineNumber>1.1</OutlineNumber><OutlineLevel>2</OutlineLevel><Summary>0</Summary><Milestone>0</Milestone><CalendarUID>-1</CalendarUID>
      <Start>2026-10-01T08:00:00</Start><Finish>2026-10-05T19:00:00</Finish><Duration>PT40H0M0S</Duration><PercentComplete>25</PercentComplete><ActualStart>2026-10-01T08:00:00</ActualStart>
      <Baseline><Number>0</Number><Start>2026-09-28T08:00:00</Start><Finish>2026-10-02T19:00:00</Finish><Duration>PT40H0M0S</Duration></Baseline>
      <ConstraintType>4</ConstraintType><ConstraintDate>2026-10-01T08:00:00</ConstraintDate><Notes>Rock expected</Notes>
      <ExtendedAttribute><FieldID>188743731</FieldID><Value>A</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743767</FieldID><Value>12.5</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743752</FieldID><Value>1</Value></ExtendedAttribute>
    </Task>
    <Task><UID>7</UID><ID>3</ID><Name>Tower B</Name><WBS>E.2</WBS><OutlineNumber>1.2</OutlineNumber><OutlineLevel>2</OutlineLevel><Summary>0</Summary><Milestone>1</Milestone><CalendarUID>1</CalendarUID>
      <Start>2026-10-12T19:00:00</Start><Finish>2026-10-12T19:00:00</Finish><Duration>PT0H0M0S</Duration>
      <PredecessorLink><PredecessorUID>6</PredecessorUID><Type>1</Type><LinkLag>12000</LinkLag><LagFormat>7</LagFormat></PredecessorLink>
      <PredecessorLink><PredecessorUID>5</PredecessorUID><Type>3</Type><LinkLag>28800</LinkLag><LagFormat>8</LagFormat></PredecessorLink>
      <PredecessorLink><PredecessorUID>42</PredecessorUID></PredecessorLink>
    </Task>
  </Tasks>
</Project>`;
    const doc = parseMsProjectXml(Buffer.from(file), "towers.xml");
    expect(parseScheduleDocument(doc)).toEqual(doc);
    expect(doc.source).toEqual({ format: "mspdi", fileName: "towers.xml", application: "Microsoft Project" });
    expect(doc.warnings).toEqual([{ projectId: "1", message: "Task 7 (Tower B) links to task 42, which the file does not have; the link is left out." }]);
    const [p] = doc.projects;
    expect(p).toMatchObject({ id: "1", name: "Towers", statusDate: "2026-10-05T17:00:00", defaultCalendarId: "1" });
    expect(p!.calendars).toEqual([
      {
        id: "1",
        name: "Six day week",
        hoursPerDay: 10,
        week: [
          { day: "sunday", hours: [] },
          { day: "monday", hours: [{ from: "08:00", to: "13:00" }, { from: "14:00", to: "19:00" }] },
        ],
        exceptions: [
          { from: "2026-10-02", to: "2026-10-02", working: false },
          { from: "2026-11-08", to: "2026-11-09", name: "Diwali", working: false },
        ],
      },
    ]);
    expect(p!.activities).toEqual([
      { id: "0", name: "Towers", summary: true, milestone: false },
      { id: "5", guid: "6A1B", wbsCode: "E", outlineNumber: "1", outlineLevel: 1, name: "Excavation", summary: true, milestone: false, start: "2026-10-01T08:00:00", finish: "2026-10-12T19:00:00" },
      {
        id: "6",
        parentId: "5",
        wbsCode: "E.1",
        outlineNumber: "1.1",
        outlineLevel: 2,
        name: "Tower A",
        summary: false,
        milestone: false,
        start: "2026-10-01T08:00:00",
        finish: "2026-10-05T19:00:00",
        actualStart: "2026-10-01T08:00:00",
        durationHours: 40,
        constraint: { type: "start_no_earlier_than", date: "2026-10-01T08:00:00" },
        percentComplete: 25,
        percentCompleteType: "duration",
        notes: "Rock expected",
        udfs: [
          { udfId: "188743731", value: "A" },
          { udfId: "188743767", value: 12.5 },
          { udfId: "188743752", value: true },
        ],
      },
      { id: "7", parentId: "5", wbsCode: "E.2", outlineNumber: "1.2", outlineLevel: 2, name: "Tower B", summary: false, milestone: true, calendarId: "1", start: "2026-10-12T19:00:00", finish: "2026-10-12T19:00:00", durationHours: 0 },
    ]);
    // Lags in hours: 12000 tenths of a minute is 20 working hours; 28800 elapsed is 48 hours.
    expect(p!.relationships).toEqual([
      { predecessorId: "6", successorId: "7", type: "FS", lagHours: 20 },
      { predecessorId: "5", successorId: "7", type: "SS", lagHours: 48, lagCalendar: "elapsed" },
    ]);
    expect(p!.baselines).toEqual([{ index: 0, activities: [{ activityId: "6", start: "2026-09-28T08:00:00", finish: "2026-10-02T19:00:00", durationHours: 40 }] }]);
    expect(p!.udfDefinitions).toEqual([
      { id: "188743731", subject: "activity", name: "Tower", dataType: "text" },
      { id: "188743767", subject: "activity", name: "Number1", dataType: "number" },
      { id: "188743752", subject: "activity", name: "Ready", dataType: "flag" },
    ]);
  });

  it("turns lags into working days of the file's hours per day", async () => {
    const t = (await reader.open(Buffer.from(xml.replace("<Name>Road programme</Name>", "<Name>Road programme</Name><MinutesPerDay>600</MinutesPerDay><CalendarUID>1</CalendarUID><Calendars><Calendar><UID>1</UID><Name>Standard</Name></Calendar></Calendars>")), { maxRows: 100 })).table("Tasks");
    // 4800 tenths of a minute is 8 hours: under one 10-hour day, so 1 day; -9600 is 16 hours, 2 days.
    expect(t.rows[3]![5]).toBe("1.1SS+1d, 1FS-2d, 1.1FF, UID 99");
    const longer = (await reader.open(Buffer.from(xml.replace("<LinkLag>4800</LinkLag>", "<LinkLag>18000</LinkLag>").replace("<Name>Road programme</Name>", "<Name>Road programme</Name><MinutesPerDay>600</MinutesPerDay><CalendarUID>1</CalendarUID><Calendars><Calendar><UID>1</UID><Name>Standard</Name></Calendar></Calendars>")), { maxRows: 100 })).table("Tasks");
    // 30 hours over 10-hour days is 3 days (over the default 8-hour day it would be 4).
    expect(longer.rows[3]![5]).toBe("1.1SS+3d, 1FS-2d, 1.1FF, UID 99");
  });

  it("refuses XML that is not an MS Project schedule, and too many tasks", async () => {
    await expect(reader.open(Buffer.from('<?xml version="1.0"?><Other/>'), { maxRows: 100 })).rejects.toThrow(/not an MS Project schedule/);
    await expect(reader.open(Buffer.from("<?xml version=\"1.0\"?><Project><Tasks><Task>"), { maxRows: 100 })).rejects.toThrow(/could not be read|not an MS Project/);
    await expect(reader.open(Buffer.from(xml), { maxRows: 2 })).rejects.toThrow("The schedule has more than 2 tasks. Split the file and import the parts one after another.");
  });
});
