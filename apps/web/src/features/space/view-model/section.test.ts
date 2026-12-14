import type { CrossSection, TimelineFrame } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { sectionStack } from "./section";

const CROSS_SECTION: CrossSection = {
  carriagewayWidthM: 7,
  medianWidthM: 1.5,
  shoulderWidthM: 1.5,
  layers: [
    { layer: "subgrade", thicknessM: 0.5 },
    { layer: "gsb", thicknessM: 0.2 },
    { layer: "wmm", thicknessM: 0.25 },
  ],
};

/**
 * Subgrade done on both lanes to 3+000, but a range correction took 1+800 to 2+100 out of the left lane again; GSB
 * done to 1+000 on the right lane only, planned to 2+000; WMM planned to 500, nothing done.
 */
const FRAME: TimelineFrame = {
  date: "2026-08-31",
  nodes: [],
  lanes: [
    { layer: "subgrade", lane: "lhs", covered: [[0, 1800], [2100, 3000]], planned: [[0, 3000]] },
    { layer: "subgrade", lane: "rhs", covered: [[0, 3000]], planned: [[0, 3000]] },
    { layer: "gsb", lane: "lhs", covered: [], planned: [[0, 2000]] },
    { layer: "gsb", lane: "rhs", covered: [[0, 1000]], planned: [[0, 2000]] },
    { layer: "wmm", lane: "lhs", covered: [], planned: [[0, 500]] },
    { layer: "wmm", lane: "rhs", covered: [], planned: [[0, 500]] },
  ],
};

const statusAt = (chainage: number) =>
  Object.fromEntries(sectionStack(FRAME, CROSS_SECTION, chainage).map((l) => [l.layer, l.lanes.map((x) => `${x.lane}:${x.done ? "done" : x.planned ? "planned" : "-"}`).join(" ")]));

describe("sectionStack", () => {
  it("stacks the layers bottom up from formation level with their true thickness", () => {
    expect(sectionStack(FRAME, CROSS_SECTION, 500).map((l) => [l.layer, l.baseM, l.thicknessM])).toEqual([
      ["subgrade", 0, 0.5],
      ["gsb", 0.5, 0.2],
      ["wmm", 0.7, 0.25],
    ]);
  });

  it("gives each layer's status per lane at the chainage", () => {
    expect(statusAt(800)).toEqual({ subgrade: "lhs:done rhs:done", gsb: "lhs:planned rhs:done", wmm: "lhs:- rhs:-" });
  });

  it("shows the stretch a range correction took out again as not done on that lane only", () => {
    expect(statusAt(1950)).toEqual({ subgrade: "lhs:planned rhs:done", gsb: "lhs:planned rhs:planned", wmm: "lhs:- rhs:-" });
  });

  it("reads ranges as half open: the start chainage is in, the end is out", () => {
    expect(statusAt(1000).gsb).toBe("lhs:planned rhs:planned");
    expect(statusAt(2100).subgrade).toBe("lhs:done rhs:done");
  });

  it("shows nothing done or planned without a frame or for a layer the frame does not have", () => {
    expect(sectionStack(null, CROSS_SECTION, 800).flatMap((l) => l.lanes.map((x) => x.done || x.planned))).toEqual([false, false, false, false, false, false]);
    const extra = { ...CROSS_SECTION, layers: [...CROSS_SECTION.layers, { layer: "bc", thicknessM: 0.04 }] };
    expect(sectionStack(FRAME, extra, 800).at(-1)).toEqual({
      layer: "bc",
      baseM: 0.95,
      thicknessM: 0.04,
      lanes: [
        { lane: "lhs", done: false, planned: false },
        { lane: "rhs", done: false, planned: false },
      ],
    });
  });
});
