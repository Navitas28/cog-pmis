import { describe, expect, it } from "vitest";
import { sourceFieldList, sourceFieldsLine } from "./source-fields";

describe("source fields of a schedule file", () => {
  it("lists activity codes first, then UDFs, each as a name and its value, as the reader wrote them", () => {
    const fields = { codes: { Floor: "GF", Tower: "A" }, udfs: { "BoQ Item": "2.1 Earthwork excavation", "Planned Quantity": 1250.5, Approved: true } };
    expect(sourceFieldList(fields)).toEqual([
      { kind: "code", name: "Floor", value: "GF" },
      { kind: "code", name: "Tower", value: "A" },
      { kind: "udf", name: "BoQ Item", value: "2.1 Earthwork excavation" },
      { kind: "udf", name: "Planned Quantity", value: "1250.5" },
      { kind: "udf", name: "Approved", value: "Yes" },
    ]);
  });

  it("reads the JSON text an import row holds, and gives nothing for none or for text that is not source fields", () => {
    expect(sourceFieldList('{"codes":{"Structure":"CLR"},"udfs":{}}')).toEqual([{ kind: "code", name: "Structure", value: "CLR" }]);
    expect(sourceFieldList(null)).toEqual([]);
    expect(sourceFieldList("")).toEqual([]);
    expect(sourceFieldList("not json")).toEqual([]);
    expect(sourceFieldList("[1,2]")).toEqual([]);
    expect(sourceFieldList({ codes: {}, udfs: { Note: null } })).toEqual([]);
  });

  it("writes them on one line for a table cell", () => {
    expect(sourceFieldsLine({ codes: { Tower: "A" }, udfs: { "Planned Quantity": 980 } })).toBe("Tower: A · Planned Quantity: 980");
    expect(sourceFieldsLine(null)).toBe("");
  });

  it("names a Primavera P6 WBS summary by its WBS code first", () => {
    expect(sourceFieldsLine('{"codes":{},"udfs":{},"wbsCode":"TWR-01.SUB"}')).toBe("WBS code: TWR-01.SUB");
    expect(sourceFieldList({ codes: { Tower: "A" }, udfs: {}, wbsCode: " " })).toEqual([{ kind: "code", name: "Tower", value: "A" }]);
  });
});
