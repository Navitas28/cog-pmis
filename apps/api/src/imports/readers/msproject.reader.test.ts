import { describe, expect, it } from "vitest";
import { MsProjectReader } from "./msproject.reader";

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
  });

  it("gives one table of tasks with MS Project's column names: outline, links with type and lag, first resource and custom fields by alias", async () => {
    const book = await reader.open(Buffer.from(xml), { maxRows: 100 });
    expect(book.sheets).toEqual(["Tasks"]);
    const t = book.table("Tasks");
    expect(t.rows).toEqual([
      ["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Location", "BOQ items"],
      ["1", "1", "Stretch 1", "2026-10-01", "2026-12-20", null, null, null, null],
      ["2", "1.1", "GSB 0+000 to 2+500", "2026-10-01", "2026-11-10", null, "Mahesh Gowda", "P1-ST1", "B1"],
      ["3", "1.2", "WMM 0+000 to 2+500", "2026-10-20", "2026-12-20", "1.1SS+1d, 1FS-2d, 1.1FF, UID 99", null, null, null],
    ]);
    expect(t.texts).toEqual(t.rows);
  });

  it("refuses XML that is not an MS Project schedule, and too many tasks", async () => {
    await expect(reader.open(Buffer.from('<?xml version="1.0"?><Other/>'), { maxRows: 100 })).rejects.toThrow(/not an MS Project schedule/);
    await expect(reader.open(Buffer.from("<?xml version=\"1.0\"?><Project><Tasks><Task>"), { maxRows: 100 })).rejects.toThrow(/could not be read|not an MS Project/);
    await expect(reader.open(Buffer.from(xml), { maxRows: 2 })).rejects.toThrow("The schedule has more than 2 tasks. Split the file and import the parts one after another.");
  });
});
