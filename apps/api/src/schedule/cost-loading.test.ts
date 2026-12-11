import { describe, expect, it } from "vitest";
import { plannedFractionAt, plannedValueByMonth } from "./cost-loading";

describe("cost loading", () => {
  it("spreads an activity's value evenly over its calendar days, split by month", () => {
    const months = plannedValueByMonth([{ start: "2026-01-30", finish: "2026-02-01", value: 300 }]);
    expect(Object.fromEntries(months)).toEqual({ "2026-01": 200, "2026-02": 100 });
  });

  it("puts a one-day activity entirely in its month and sums activities", () => {
    const months = plannedValueByMonth([
      { start: "2026-03-15", finish: "2026-03-15", value: 50 },
      { start: "2026-03-01", finish: "2026-04-30", value: 610 },
    ]);
    expect(Object.fromEntries(months)).toEqual({ "2026-03": 360, "2026-04": 300 });
  });

  it("ignores activities with no value", () => {
    expect(plannedValueByMonth([{ start: "2026-01-01", finish: "2026-01-10", value: 0 }]).size).toBe(0);
  });

  it("gives the planned fraction done by the end of a date", () => {
    expect(plannedFractionAt("2026-01-01", "2026-01-10", "2025-12-31")).toBe(0);
    expect(plannedFractionAt("2026-01-01", "2026-01-10", "2026-01-01")).toBeCloseTo(0.1);
    expect(plannedFractionAt("2026-01-01", "2026-01-10", "2026-01-05")).toBeCloseTo(0.5);
    expect(plannedFractionAt("2026-01-01", "2026-01-10", "2026-01-10")).toBe(1);
    expect(plannedFractionAt("2026-01-01", "2026-01-10", "2026-02-01")).toBe(1);
  });
});
