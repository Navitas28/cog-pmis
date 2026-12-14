import { describe, expect, it } from "vitest";
import { BEHIND_COLOR, NO_WORK_COLOR, progressColor } from "@/features/project/progress-colors";
import { BUILDING_LEVELS, buildingModel, buildingTimeline } from "../fixtures/building";
import { floorAppearance } from "./floor-appearance";

const settings = { statusDelayedPts: 5, aiVarianceThresholdPts: 10 };
const floor = buildingModel.nodes.find((n) => n.id === BUILDING_LEVELS[3]!.id)!;
const frame = (percent: number | null, plannedPercent: number | null) => ({ date: "2026-12-14", nodes: [{ id: floor.id, percent, plannedPercent }], lanes: [] });

describe("floorAppearance", () => {
  it("progress mode: the progress colour and the percent", () => {
    const a = floorAppearance(floor, "progress", frame(72.4, 75), settings);
    expect(a).toMatchObject({ color: progressColor(72.4), label: "72%", behind: false, aiFlag: false });
  });

  it("marks a level behind plan past the delayed threshold, in every mode", () => {
    for (const mode of ["progress", "variance", "schedule", "ai"] as const) {
      expect(floorAppearance(floor, mode, frame(40, 46), settings).behind).toBe(true);
      expect(floorAppearance(floor, mode, frame(40, 45), settings).behind).toBe(false);
    }
  });

  it("variance mode: amber and the signed points when behind; on plan when level", () => {
    expect(floorAppearance(floor, "variance", frame(30, 42.3), settings)).toMatchObject({ color: BEHIND_COLOR, label: "-12 pts" });
    expect(floorAppearance(floor, "variance", frame(60, 50), settings).label).toBe("+10 pts");
    expect(floorAppearance(floor, "variance", frame(50, 50), settings).label).toBe("On plan");
  });

  it("schedule mode: the status in words", () => {
    expect(floorAppearance(floor, "schedule", frame(100, 100), settings).label).toBe("Done");
    expect(floorAppearance(floor, "schedule", frame(0, 20), settings)).toMatchObject({ color: BEHIND_COLOR, label: "Delayed" });
    expect(floorAppearance(floor, "schedule", frame(0, 0), settings).label).toBe("Not started");
    expect(floorAppearance(floor, "schedule", frame(30, 31), settings).label).toBe("On track");
    expect(floorAppearance(floor, "schedule", frame(30, 31), settings, [], (k) => (k === "on_track" ? "Going well" : k)).label).toBe("Going well");
  });

  it("ai mode: the AI estimate and a flag past the threshold; nothing without an estimate", () => {
    const ai = [{ id: floor.id, percent: 88, reportedPercent: 100, variance: 12 }];
    expect(floorAppearance(floor, "ai", frame(100, 100), settings, ai)).toMatchObject({ label: "AI 88%", aiFlag: true });
    expect(floorAppearance(floor, "progress", frame(100, 100), settings, ai).aiFlag).toBe(true);
    expect(floorAppearance(floor, "ai", frame(100, 100), settings)).toMatchObject({ color: NO_WORK_COLOR, label: null, aiFlag: false });
  });

  it("gives a one-line hint for a tooltip: planned, how far behind, and the AI estimate", () => {
    const ai = [{ id: floor.id, percent: 31, reportedPercent: 40, variance: 9 }];
    expect(floorAppearance(floor, "progress", frame(40, 52.4), settings, ai).hint).toBe("Planned 52% · 12 pts behind · AI 31%");
    expect(floorAppearance(floor, "progress", frame(40, 41), settings).hint).toBe("Planned 41%");
    expect(floorAppearance(floor, "progress", null, settings).hint).toBe("No work placed");
    expect(floorAppearance(floor, "progress", frame(10, null), settings, [], (k) => (k === "no_plan" ? "Unplanned" : k)).hint).toBe("Unplanned");
  });

  it("a node the frame has no figures for, or no frame at all, is drawn as no work", () => {
    expect(floorAppearance(floor, "progress", null, settings)).toMatchObject({ color: NO_WORK_COLOR, label: null, behind: false });
    expect(floorAppearance(floor, "variance", { ...frame(1, 1), nodes: [] }, settings)).toMatchObject({ color: NO_WORK_COLOR, label: null });
  });

  it("reads the fixture timeline: Floor 5 today is well behind plan", () => {
    const today = buildingTimeline.frames.at(-1)!;
    const floor5 = buildingModel.nodes.find((n) => n.name === "Floor 5")!;
    expect(floorAppearance(floor5, "variance", today, settings)).toMatchObject({ color: BEHIND_COLOR, behind: true });
  });
});
