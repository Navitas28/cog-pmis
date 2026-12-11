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

describe("AI estimate roll-up", () => {
  const nodes = [
    { id: "t1", parentId: null },
    { id: "f1", parentId: "t1" },
    { id: "f2", parentId: "t1" },
  ];

  it("compares reported and AI estimate only over work the AI has looked at, weighted by value", () => {
    const r = rollUp(nodes, [
      // Floor 1: site says 80 of 100 done, AI sees 50.
      { locationNodeId: "f1", value: 100, achieved: 80, planned: 0, ai: { estimated: 50 } },
      // Floor 2: site says 300 of 300 done, AI sees 270.
      { locationNodeId: "f2", value: 300, achieved: 300, planned: 0, ai: { estimated: 270 } },
      // Floor 2, second item: no AI estimate; must not dilute the comparison.
      { locationNodeId: "f2", value: 600, achieved: 0, planned: 0 },
    ]);
    expect(r.get("f1")!.ai).toEqual({ value: 100, percent: 50, reportedPercent: 80, variance: 30 });
    expect(r.get("f2")!.ai).toEqual({ value: 300, percent: 90, reportedPercent: 100, variance: 10 });
    // Tower: AI 320 of 400 = 80%, site 380 of 400 = 95%.
    expect(r.get("t1")!.ai).toEqual({ value: 400, percent: 80, reportedPercent: 95, variance: 15 });
    expect(r.get("t1")!.percent).toBe(38);
  });

  it("has no AI figures where no AI estimate exists", () => {
    const r = rollUp(nodes, [{ locationNodeId: "f1", value: 100, achieved: 80, planned: 0 }]);
    expect(r.get("t1")!.ai).toBeNull();
  });
});
