import { describe, expect, it } from "vitest";
import { type PlanFacts } from "../schedule/plan-facts";
import { projectHealth } from "./health";

const defaults = { statusDelayedPts: 5, statusCriticalPts: 15 };
/** A dated active baseline that carries value, with allocated value: the plan a status weighs progress by. */
const valued: PlanFacts = { baseline: { name: "Baseline 1", dated: true, valued: true }, hasAllocatedValue: true };
const noValue: PlanFacts = { baseline: { name: "Baseline 1", dated: true, valued: false }, hasAllocatedValue: true };
const status = (plannedPercent: number | null, achievedPercent: number, over: { plan?: PlanFacts; hasPricedItems?: boolean } = {}, t = defaults) =>
  projectHealth({ plan: valued, hasPricedItems: true, ...over, plannedPercent, achievedPercent }, t);

describe("project status", () => {
  it("is on track while achieved trails planned by at most 5 points", () => {
    expect(status(40, 35)).toEqual({ health: "on_track", reason: null });
    expect(status(40, 52)).toEqual({ health: "on_track", reason: null });
  });

  it("is delayed beyond 5 points and critical beyond 15", () => {
    expect(status(40, 34.9).health).toBe("delayed");
    expect(status(40, 25).health).toBe("delayed");
    expect(status(40, 24.9).health).toBe("critical");
  });

  it("follows the configured thresholds", () => {
    const strict = { statusDelayedPts: 2, statusCriticalPts: 8 };
    expect(status(40, 37, {}, strict).health).toBe("delayed");
    expect(status(40, 31, {}, strict).health).toBe("critical");
  });

  it("has no plan without an active baseline, or with one whose activities have no dates", () => {
    expect(status(null, 20, { plan: { baseline: null, hasAllocatedValue: true } })).toEqual({ health: "no_plan", reason: null });
    expect(status(null, 20, { plan: { baseline: { name: "Baseline 1", dated: false, valued: false }, hasAllocatedValue: true } })).toEqual({ health: "no_plan", reason: null });
  });

  it("has no value yet when no BOQ item has both a quantity and a rate, whatever else is missing", () => {
    expect(status(null, 0, { hasPricedItems: false, plan: { ...noValue, hasAllocatedValue: false } })).toEqual({ health: "no_value", reason: "no_priced_items" });
  });

  it("has no value yet when priced items are not assigned to locations", () => {
    expect(status(null, 0, { plan: { ...noValue, hasAllocatedValue: false } })).toEqual({ health: "no_value", reason: "no_allocations" });
    // A baseline frozen with value whose allocations were removed since.
    expect(status(null, 0, { plan: { ...valued, hasAllocatedValue: false } })).toEqual({ health: "no_value", reason: "no_allocations" });
  });

  it("has no value yet when the active baseline was frozen before any value was allocated", () => {
    expect(status(null, 0, { plan: noValue })).toEqual({ health: "no_value", reason: "baseline_no_value" });
  });

  it("never reads on track off a baseline without value, even when a planned percent of 0 comes in", () => {
    expect(status(0, 0, { plan: noValue })).toEqual({ health: "no_value", reason: "baseline_no_value" });
    expect(status(0, 0, { plan: { ...valued, hasAllocatedValue: false } })).toEqual({ health: "no_value", reason: "no_allocations" });
  });
});
