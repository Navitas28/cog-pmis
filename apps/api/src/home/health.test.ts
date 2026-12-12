import { describe, expect, it } from "vitest";
import { projectHealth } from "./health";

const defaults = { statusDelayedPts: 5, statusCriticalPts: 15 };

describe("project status", () => {
  it("is on track while achieved trails planned by at most 5 points", () => {
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 35 }, defaults)).toBe("on_track");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 52 }, defaults)).toBe("on_track");
  });

  it("is delayed beyond 5 points and critical beyond 15", () => {
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 34.9 }, defaults)).toBe("delayed");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 25 }, defaults)).toBe("delayed");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 24.9 }, defaults)).toBe("critical");
  });

  it("follows the configured thresholds", () => {
    const strict = { statusDelayedPts: 2, statusCriticalPts: 8 };
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 37 }, strict)).toBe("delayed");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 31 }, strict)).toBe("critical");
  });

  it("has no status without a plan", () => {
    expect(projectHealth({ plannedPercent: null, achievedPercent: 20 }, defaults)).toBe("no_plan");
  });
});
