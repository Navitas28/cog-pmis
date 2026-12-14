import { describe, expect, it } from "vitest";
import { BEHIND_COLOR, colorFor, legendFor, NO_WORK_COLOR, progressColor, statusFor } from "./progress-colors";

const settings = { statusDelayedPts: 5, aiVarianceThresholdPts: 10 };
const figures = (percent: number | null, plannedPercent: number | null = null, ai: { percent: number; reportedPercent: number; variance: number } | null = null) => ({ percent, plannedPercent, ai });

describe("colorFor", () => {
  it("progress mode uses the progress scale, and no work when nothing is measured", () => {
    expect(colorFor("progress", figures(60, 90), settings)).toBe(progressColor(60));
    expect(colorFor("progress", figures(100), settings)).toBe("#4a3fd6");
    expect(colorFor("progress", figures(null), settings)).toBe(NO_WORK_COLOR);
  });

  it("variance mode: on plan, slightly behind, behind past the delayed threshold, ahead", () => {
    expect(statusFor("variance", figures(50, 51), settings).key).toBe("on_plan");
    expect(statusFor("variance", figures(50, 53), settings).key).toBe("slightly_behind");
    expect(statusFor("variance", figures(50, 55), settings).key).toBe("slightly_behind");
    expect(statusFor("variance", figures(50, 55.5), settings).key).toBe("behind");
    expect(statusFor("variance", figures(60, 50), settings).key).toBe("ahead");
    expect(colorFor("variance", figures(10, 40), settings)).toBe(BEHIND_COLOR);
  });

  it("variance mode without a plan or a figure is no work", () => {
    expect(statusFor("variance", figures(40, null), settings).key).toBe("none");
    expect(statusFor("variance", figures(null, 40), settings).key).toBe("none");
  });

  it("schedule mode: not started, on track, delayed, done", () => {
    expect(statusFor("schedule", figures(0, 0), settings).key).toBe("not_started");
    expect(statusFor("schedule", figures(null, null), settings).key).toBe("none");
    expect(statusFor("schedule", figures(30, 32), settings).key).toBe("on_track");
    expect(statusFor("schedule", figures(30, null), settings).key).toBe("on_track");
    expect(statusFor("schedule", figures(0, 20), settings).key).toBe("delayed");
    expect(statusFor("schedule", figures(100, 100), settings).key).toBe("done");
    expect(colorFor("schedule", figures(0, 20), settings)).toBe(BEHIND_COLOR);
  });

  it("ai mode grades the AI difference by the threshold, either direction, and shows none without an estimate", () => {
    expect(statusFor("ai", figures(50, null, { percent: 48, reportedPercent: 50, variance: 2 }), settings).key).toBe("ai_ok");
    expect(statusFor("ai", figures(50, null, { percent: 56, reportedPercent: 50, variance: -6 }), settings).key).toBe("ai_warn");
    expect(statusFor("ai", figures(100, null, { percent: 88, reportedPercent: 100, variance: 12 }), settings).key).toBe("ai_flag");
    expect(statusFor("ai", figures(0, null, { percent: 10, reportedPercent: 0, variance: -10 }), settings).key).toBe("ai_flag");
    expect(statusFor("ai", figures(50), settings).key).toBe("none");
    expect(colorFor("ai", figures(50), settings)).toBe(NO_WORK_COLOR);
  });

  it("each mode's legend lists every colour the mode can give, with the thresholds in the words", () => {
    const cases = [
      ["variance", [figures(50, 50), figures(50, 53), figures(10, 40), figures(60, 50)]],
      ["schedule", [figures(0, 0), figures(30, 30), figures(0, 20), figures(100, 100)]],
      ["ai", [figures(50, null, { percent: 50, reportedPercent: 50, variance: 0 }), figures(50, null, { percent: 56, reportedPercent: 50, variance: -6 }), figures(50, null, { percent: 70, reportedPercent: 50, variance: -20 })]],
    ] as const;
    for (const [mode, all] of cases) {
      const legend = legendFor(mode, settings).map((l) => l.color);
      for (const f of all) expect(legend).toContain(colorFor(mode, f, settings));
    }
    expect(legendFor("progress", settings).map((l) => l.label)).toEqual(["Not started", "1-25%", "26-50%", "51-75%", "76-99%", "Done"]);
    expect(legendFor("variance", settings).map((l) => l.label)).toContain("More than 5 pts behind plan");
    expect(legendFor("ai", settings).map((l) => l.label)).toContain("Reported and AI differ by 10+ pts");
  });

  it("names statuses through the label helper, so a company's own words show", () => {
    const label = (key: string) => ({ on_track: "Going well", delayed: "Late" })[key] ?? key;
    expect(statusFor("schedule", figures(30, 31), settings, label).label).toBe("Going well");
    expect(legendFor("schedule", settings, label).map((l) => l.label)).toContain("Late (5+ pts behind)");
  });
});
