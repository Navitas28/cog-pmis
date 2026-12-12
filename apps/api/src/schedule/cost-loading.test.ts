import { describe, expect, it } from "vitest";
import { COST_CURVES } from "@pmis/shared";
import { mixedFractionAt, plannedFractionAt, plannedValueByMonth } from "./cost-loading";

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

describe("cost loading curves", () => {
  // Ten days: by the end of day 5 half the time has passed.
  const at = (curve: Parameters<typeof plannedFractionAt>[3], on: string) => plannedFractionAt("2026-01-01", "2026-01-10", on, curve);

  it("keeps linear as the default", () => {
    expect(at("linear", "2026-01-05")).toBeCloseTo(0.5);
    expect(at(undefined, "2026-01-05")).toBeCloseTo(0.5);
  });

  it("plans most of the value early on a front-loaded curve and late on a back-loaded one", () => {
    // Front-loaded: 1 - (1 - t)^2 at t = 0.5 gives 0.75; back-loaded t^2 gives 0.25.
    expect(at("front_loaded", "2026-01-05")).toBeCloseTo(0.75);
    expect(at("back_loaded", "2026-01-05")).toBeCloseTo(0.25);
    expect(at("front_loaded", "2026-01-02")).toBeCloseTo(0.36);
    expect(at("back_loaded", "2026-01-02")).toBeCloseTo(0.04);
  });

  it("is slow, then fast, then slow on an S-shaped curve", () => {
    // 3t^2 - 2t^3: 0.104 at t = 0.2, 0.5 at t = 0.5, 0.896 at t = 0.8.
    expect(at("s_curve", "2026-01-02")).toBeCloseTo(0.104);
    expect(at("s_curve", "2026-01-05")).toBeCloseTo(0.5);
    expect(at("s_curve", "2026-01-08")).toBeCloseTo(0.896);
  });

  it("reaches 0 before the start and the whole value at the finish on every curve", () => {
    for (const c of COST_CURVES) {
      expect(at(c, "2025-12-31")).toBe(0);
      expect(at(c, "2026-01-10")).toBe(1);
    }
  });

  it("spreads a front-loaded value by month and still adds up to the whole value", () => {
    // 2026-01-01 to 2026-02-28 is 59 days; January is 31 of them, t = 31/59.
    const months = Object.fromEntries(plannedValueByMonth([{ start: "2026-01-01", finish: "2026-02-28", value: 1000, curve: "front_loaded" }]));
    const t = 31 / 59;
    expect(months["2026-01"]).toBeCloseTo(1000 * (1 - (1 - t) ** 2));
    expect(months["2026-01"]! + months["2026-02"]!).toBeCloseTo(1000);
    expect(months["2026-01"]).toBeGreaterThan(700);
  });
});

describe("activities loaded along several curves", () => {
  it("weights each curve's share by its value", () => {
    // 300 front-loaded (0.75 at half time) and 100 back-loaded (0.25): (225 + 25) / 400.
    const parts = [
      { curve: "front_loaded" as const, value: 300 },
      { curve: "back_loaded" as const, value: 100 },
    ];
    expect(mixedFractionAt(parts, "2026-01-01", "2026-01-10", "2026-01-05")).toBeCloseTo(0.625);
  });

  it("falls back to the given curve without value", () => {
    expect(mixedFractionAt([], "2026-01-01", "2026-01-10", "2026-01-05", "back_loaded")).toBeCloseTo(0.25);
  });
});
