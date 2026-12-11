import { describe, expect, it } from "vitest";
import { projectHealth } from "./health";

describe("project status", () => {
  it("is on track while achieved trails planned by at most 5 points", () => {
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 35 })).toBe("on_track");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 52 })).toBe("on_track");
  });

  it("is delayed beyond 5 points and critical beyond 15", () => {
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 34.9 })).toBe("delayed");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 25 })).toBe("delayed");
    expect(projectHealth({ plannedPercent: 40, achievedPercent: 24.9 })).toBe("critical");
  });

  it("has no status without a plan", () => {
    expect(projectHealth({ plannedPercent: null, achievedPercent: 20 })).toBe("no_plan");
  });
});
