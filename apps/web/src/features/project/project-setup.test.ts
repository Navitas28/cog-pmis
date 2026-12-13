import { type DataGap, resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { setupView } from "./project-setup";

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
    expect(setupView({ total: 8, done: 8, groups: [] }, building)).toBeNull();
    expect(setupView(null, building)).toBeNull();
  });

  it("says how many rules are done and how many open gaps block actions", () => {
    const v = setupView({ total: 8, done: 6, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }] }, building)!;
    expect(v.summary).toBe("6 of 8 done · 1 blocking");
    expect(v.percent).toBe(75);
    expect(setupView({ total: 3, done: 2, groups: [{ area: "schedule", gaps: [noBaseline] }] }, building)!.summary).toBe("2 of 3 done");
  });

  it("titles each group with the area's words and keeps the API's order", () => {
    const v = setupView({ total: 8, done: 5, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }, { area: "locations", gaps: [noAllocations] }] }, building)!;
    expect(v.groups.map((g) => g.title)).toEqual(["BOQ", "Schedule", "Locations"]);
    expect(setupView({ total: 8, done: 7, groups: [{ area: "boq", gaps: [noRate] }] }, road)!.groups[0]!.title).toBe("Schedule of rates");
  });

  it("links each gap to the screen and filter where it is fixed, and names what a blocking gap stops", () => {
    const v = setupView({ total: 8, done: 6, groups: [{ area: "boq", gaps: [noRate] }, { area: "schedule", gaps: [noBaseline] }] }, building)!;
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
