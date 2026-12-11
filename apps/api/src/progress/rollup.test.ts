import { describe, expect, it } from "vitest";
import { rollUp } from "./rollup";

describe("location roll-up", () => {
  const nodes = [
    { id: "site", parentId: null },
    { id: "t1", parentId: "site" },
    { id: "f1", parentId: "t1" },
    { id: "f2", parentId: "t1" },
    { id: "t2", parentId: "site" },
  ];

  it("weights progress by value, not by a plain average of children", () => {
    const r = rollUp(nodes, [
      // Floor 1: small item fully done. Floor 2: big item 10% done.
      { locationNodeId: "f1", value: 100, achieved: 100, planned: 100 },
      { locationNodeId: "f2", value: 900, achieved: 90, planned: 450 },
    ]);
    expect(r.get("f1")).toMatchObject({ value: 100, achieved: 100, percent: 100, plannedPercent: 100 });
    expect(r.get("t1")).toMatchObject({ value: 1000, achieved: 190, percent: 19, plannedPercent: 55 });
  });

  it("includes allocations placed directly on a parent node", () => {
    const r = rollUp(nodes, [
      { locationNodeId: "t1", value: 1000, achieved: 500, planned: 0 },
      { locationNodeId: "f1", value: 1000, achieved: 0, planned: 0 },
      { locationNodeId: "t2", value: 2000, achieved: 2000, planned: 0 },
    ]);
    expect(r.get("t1")!.percent).toBe(25);
    expect(r.get("site")).toMatchObject({ value: 4000, achieved: 2500, percent: 62.5 });
  });

  it("reports no percent for a location with no allocated value", () => {
    expect(rollUp(nodes, []).get("t2")).toMatchObject({ value: 0, percent: null, plannedPercent: null });
  });
});
