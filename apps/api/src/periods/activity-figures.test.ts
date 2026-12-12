import { describe, expect, it } from "vitest";
import { activityShares } from "./activity-figures";

const range = { start: "2026-11-01", end: "2026-11-30" };

describe("activity shares in a period", () => {
  it("weights linked work by value: done before, in and by period end, and measured", () => {
    // 100 m3 at 1,000 (value 100,000): 40 done before, 20 in the period, 50 measured.
    // 10 nos at 30,000 (value 300,000): nothing before, 5 in the period, nothing measured.
    const s = activityShares(
      {
        links: [
          { allocated: 100, rate: 1000, split: 1, doneBefore: 40, cumulative: 60, measured: 50 },
          { allocated: 10, rate: 30_000, split: 1, doneBefore: 0, cumulative: 5, measured: 0 },
        ],
        plan: [],
      },
      range,
    );
    // Done: (0.6 x 100k + 0.5 x 300k) / 400k = 52.5%. Before: 0.4 x 100k / 400k = 10%. Measured: 0.5 x 100k / 400k = 12.5%.
    expect(s.donePercent).toBeCloseTo(52.5, 6);
    expect(s.achievedPercent).toBeCloseTo(42.5, 6);
    expect(s.measuredPercent).toBeCloseTo(12.5, 6);
    expect(s.plannedPercent).toBeNull();
  });

  it("an allocation shared between activities counts with its link split, and done is capped at the allocated quantity", () => {
    const s = activityShares(
      {
        links: [
          { allocated: 100, rate: 100, split: 0.25, doneBefore: 120, cumulative: 120, measured: null },
          { allocated: 100, rate: 100, split: 0.75, doneBefore: 0, cumulative: 0, measured: null },
        ],
        plan: [],
      },
      range,
    );
    expect(s.donePercent).toBeCloseTo(25, 6);
    expect(s.achievedPercent).toBeCloseTo(0, 6);
    // No measured quantity frozen on any link (a period closed before measured was frozen).
    expect(s.measuredPercent).toBeNull();
  });

  it("planned share by period end comes from the baseline slices, weighted by value", () => {
    const s = activityShares(
      {
        links: [],
        plan: [
          // Half of November: linear from 16 Nov to 15 Dec, so 15 of 30 days are planned by 30 Nov.
          { start: "2026-11-16", finish: "2026-12-15", quantity: 30, rate: 100 },
          // Finished before the period ends.
          { start: "2026-10-01", finish: "2026-10-31", quantity: 10, rate: 100 },
        ],
      },
      range,
    );
    // (15 x 100 + 10 x 100) / (40 x 100) = 62.5%.
    expect(s.plannedPercent).toBeCloseTo(62.5, 6);
    expect(s.donePercent).toBeNull();
  });

  it("work without rates is weighted by quantity share", () => {
    const s = activityShares(
      {
        links: [
          { allocated: 10, rate: null, split: 1, doneBefore: 0, cumulative: 10, measured: 10 },
          { allocated: 1000, rate: 0, split: 1, doneBefore: 0, cumulative: 0, measured: 0 },
        ],
        plan: [],
      },
      range,
    );
    expect(s.donePercent).toBeCloseTo(50, 6);
    expect(s.measuredPercent).toBeCloseTo(50, 6);
  });
});
