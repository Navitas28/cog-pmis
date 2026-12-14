import { type DataGap, resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { setupBadge, setupView } from "./project-setup";

const building = (key: string, form: "one" | "many" | "short" = "one") => resolveLabel(key, { vertical: "building" }, form);
const road = (key: string, form: "one" | "many" | "short" = "one") => resolveLabel(key, { project: { boq: { one: "Schedule of rates", many: "Schedules of rates" } } }, form);

const noRate: DataGap = {
  rule: "boq_item_no_rate",
  severity: "blocking",
  areas: ["boq", "schedule", "bills", "cash", "position"],
  blocks: ["boq_submit", "bill_create"],
  count: 3,
  message: "3 BOQ items have no rate",
  fix: { path: "/boq", search: { missing: "rate" }, label: "Add rates" },
};
const noBaseline: DataGap = {
  rule: "no_baseline",
  severity: "warning",
  areas: ["schedule", "progress", "periods", "cash"],
  blocks: [],
  count: 1,
  message: "The project has no baseline",
  fix: { path: "/schedule", search: {}, label: "Save a baseline" },
};
const noAllocations: DataGap = {
  rule: "location_no_allocations",
  severity: "warning",
  areas: ["locations", "boq"],
  blocks: [],
  count: 2,
  message: "2 locations have no allocations",
  fix: { path: "/locations", search: { allocations: "none" }, label: "Allocate BOQ items" },
};

describe("project setup widget", () => {
  it("is hidden once every rule is done, and when the role sees no rule", () => {
    expect(setupView({ total: 8, done: 8, groups: [], passed: [] }, building)).toBeNull();
    expect(setupView(null, building)).toBeNull();
  });

  it("counts what is left by colour, and names what the red items stop", () => {
    const v = setupView({ total: 8, done: 5, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }, { area: "locations", gaps: [noAllocations] }], passed: [] }, building)!;
    expect(v.counts).toEqual({ blocking: "1 to fix before BOQ approval and running bills", warnings: "2 warnings", passed: "5 checks passed" });
    expect(v.progress).toEqual({ label: "5 of 8 checks passed", percent: 63 });
  });

  it("says red items stop actions only while one is open", () => {
    const blocked = setupView({ total: 8, done: 6, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }], passed: [] }, building)!;
    expect(blocked.guidance).toBe("Red items stop actions until you fix them. Amber items are warnings.");
    const warned = setupView({ total: 8, done: 7, groups: [{ area: "schedule", gaps: [noBaseline] }], passed: [] }, building)!;
    expect(warned.guidance).toBe("Nothing blocks work. The warnings below make figures more complete.");
  });

  it("leaves out a count that is zero, and says one check or warning in the singular", () => {
    const v = setupView({ total: 2, done: 1, groups: [{ area: "schedule", gaps: [noBaseline] }], passed: [] }, building)!;
    expect(v.counts).toEqual({ blocking: null, warnings: "1 warning", passed: "1 check passed" });
    const none = setupView({ total: 1, done: 0, groups: [{ area: "boq", gaps: [noRate] }], passed: [] }, building)!;
    expect(none.counts).toEqual({ blocking: "1 to fix before BOQ approval and running bills", warnings: null, passed: null });
  });

  it("names every action the red items stop once, in the project's words", () => {
    const noUnit: DataGap = { ...noRate, rule: "boq_item_no_unit", blocks: ["boq_submit", "bill_create", "bill_submit", "progress_record"] };
    const all: DataGap = { ...noRate, blocks: ["boq_submit", "bill_create", "bill_submit", "baseline_save"] };
    const customer: DataGap = { ...noRate, rule: "contract_no_customer", blocks: ["bill_create", "bill_submit"] };
    const view = (gaps: DataGap[], L = building) => setupView({ total: 8, done: 8 - gaps.length, groups: [{ area: "boq", gaps }], passed: [] }, L)!.counts.blocking;
    expect(view([customer])).toBe("1 to fix before running bills");
    expect(view([all, noUnit, customer])).toBe("3 to fix before BOQ approval, running bills, progress updates and a new baseline");
    expect(view([noUnit], road)).toBe("1 to fix before schedule of rates approval, running bills and progress updates");
  });

  it("lists the passed checks so the total adds up", () => {
    const passed = [{ rule: "no_baseline" as const, message: "The project has a baseline" }];
    const v = setupView({ total: 2, done: 1, groups: [{ area: "boq", gaps: [noRate] }], passed }, building)!;
    expect(v.passed).toEqual(passed);
  });

  it("titles each group with the area's words and keeps the API's order", () => {
    const v = setupView({ total: 8, done: 5, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }, { area: "locations", gaps: [noAllocations] }], passed: [] }, building)!;
    expect(v.groups.map((g) => g.title)).toEqual(["BOQ", "Schedule", "Locations"]);
    expect(setupView({ total: 8, done: 7, groups: [{ area: "boq", gaps: [noRate] }], passed: [] }, road)!.groups[0]!.title).toBe("Schedule of rates");
  });

  it("links each gap to the screen and filter where it is fixed, and names what a blocking gap stops", () => {
    const v = setupView({ total: 8, done: 6, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }], passed: [] }, building)!;
    expect(v.groups[0]!.items[0]).toEqual({
      rule: "boq_item_no_rate",
      message: "3 BOQ items have no rate",
      blocking: true,
      blocks: "Blocks: submit the BOQ for approval, create a running bill",
      fix: { to: "/projects/$projectId/boq", search: { missing: "rate" }, label: "Add rates" },
    });
    expect(v.groups[1]!.items[0]).toMatchObject({ blocking: false, blocks: null, fix: { to: "/projects/$projectId/schedule", search: {} } });
  });
});

describe("setup incomplete pill on the project header", () => {
  const noUnit: DataGap = { ...noRate, rule: "boq_item_no_unit", count: 46, message: "46 BOQ items have no unit" };

  it("counts the blocking gaps to fix, like the portfolio badge, in the project's words", () => {
    expect(setupBadge({ total: 8, done: 5, groups: [{ area: "boq", gaps: [noRate, noUnit] }, { area: "schedule", gaps: [noBaseline] }], passed: [] }, building)).toEqual({ count: 2, title: "2 to fix: see project setup" });
    const job = (key: string, form: "one" | "many" | "short" = "one") => resolveLabel(key, { project: { project: { one: "Job", many: "Jobs" } } }, form);
    expect(setupBadge({ total: 8, done: 7, groups: [{ area: "boq", gaps: [noRate] }], passed: [] }, job)!.title).toBe("1 to fix: see job setup");
  });

  it("is hidden with only warnings open, once nothing is missing, and when the role sees no gap", () => {
    expect(setupBadge({ total: 8, done: 6, groups: [{ area: "schedule", gaps: [noBaseline] }, { area: "locations", gaps: [noAllocations] }], passed: [] }, building)).toBeNull();
    expect(setupBadge({ total: 8, done: 8, groups: [], passed: [] }, building)).toBeNull();
    expect(setupBadge(null, building)).toBeNull();
  });
});
