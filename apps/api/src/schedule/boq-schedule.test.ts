import { boqScheduleInput, resolveLabel, spanProblem } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { type BoqScheduleItem, boqScheduleTable, planBoqSchedule } from "./boq-schedule";

const label = (key: string, form: "one" | "many" = "one") => resolveLabel(key, {}, form);
/** Items by code; the parent is named by its code, and an item something names as parent is a group. */
function boq(...list: [code: string, parent?: string | null, over?: Partial<BoqScheduleItem>][]): BoqScheduleItem[] {
  const parents = new Set(list.map(([, p]) => p));
  return list.map(([code, parent, over]) => ({ id: code, parentId: parent ?? null, code, name: `Item ${code}`, isLeaf: !parents.has(code), status: "draft", assigned: false, ...over }));
}
const plan = (...list: Parameters<typeof boq>) => planBoqSchedule(boq(...list), label);
const outline = (p: ReturnType<typeof planBoqSchedule>) => p.rows.map((r) => `${"  ".repeat(r.depth)}${r.code}${r.isSummary ? "*" : ""}`);

describe("planning a schedule from the BOQ", () => {
  it("keeps the BOQ's hierarchy, in outline order", () => {
    expect(outline(plan(["1"], ["1.10", "1"], ["1.2", "1"], ["2"]))).toEqual(["1*", "  1.2", "  1.10", "2"]);
  });

  it("follows the BOQ's parents where the codes do not say them", () => {
    const p = plan(["EXV-000"], ["EXV-1", "EXV-000"], ["EXV-2", "EXV-000"]);
    expect(outline(p)).toEqual(["EXV-000*", "  EXV-1", "  EXV-2"]);
    expect(p.rows[1]!.parent).toBe("EXV-000");
  });

  it("leaves out cancelled items, and groups with nothing left under them", () => {
    expect(outline(plan(["1"], ["1.1", "1", { status: "cancelled" }], ["2"], ["2.1", "2", { status: "cancelled" }], ["2.2", "2"]))).toEqual(["2*", "  2.2"]);
  });

  it("refuses codes that differ only in case, are too long, or put items under an item with work", () => {
    expect(plan(["A"], ["a"]).problems[0]).toContain("A and a");
    expect(plan(["9".repeat(61)]).problems[0]).toContain("longer than 60 characters");
    expect(plan(["1"], ["1.2", "1"], ["1.2.1", "1"]).problems[0]).toContain("1.2.");
    expect(plan(["1"], ["1.1", "1"]).problems).toEqual([]);
  });

  it("does not name work by a code that holds a separator, and says so", () => {
    const p = plan(["1,2"], ["3"]);
    expect(p.warnings[0]).toContain("1,2");
    const { rows } = boqScheduleTable(p.rows, () => ({ start: "2027-01-01", finish: "2027-02-01" }));
    expect(rows.slice(1).map((r) => r[5])).toEqual([null, "3"]);
  });

  it("changes its revision with the items, not with the work assigned", () => {
    const base = plan(["1"]).revision;
    expect(plan(["1", null, { assigned: true }]).revision).toBe(base);
    expect(plan(["1", null, { name: "Other" }]).revision).not.toBe(base);
    expect(plan(["1"], ["2"]).revision).not.toBe(base);
  });
});

describe("dates of a schedule from the BOQ", () => {
  const period = { start: "2027-01-10", finish: "2027-03-01" };
  it("need both ends, in order, inside the overall dates; one day is enough", () => {
    expect(spanProblem({ start: "2027-01-10", finish: "" })).toMatch(/start and an end/);
    expect(spanProblem({ start: "2027-01-10", finish: "2027-01-09" })).toMatch(/before the start/);
    expect(spanProblem({ start: "2027-01-10", finish: "2027-01-10" }, period)).toBeNull();
    expect(spanProblem({ start: "2027-01-09", finish: "2027-02-01" }, period)).toMatch(/Outside/);
  });
  it("are checked in the request", () => {
    const ok = (v: object) => boqScheduleInput.safeParse({ revision: "x", ...period, ...v }).success;
    expect(ok({})).toBe(true);
    expect(ok({ finish: "2027-01-09" })).toBe(false);
    expect(ok({ finish: "2027-02-30" })).toBe(false);
    expect(ok({ dates: [{ start: "2027-01-10", finish: "2027-04-01", codes: ["1"] }] })).toBe(false);
  });
});
