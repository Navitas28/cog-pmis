import { describe, expect, it } from "vitest";
import { DEFAULT_LENS } from "../view-model/camera-presets";
import { alignmentLine } from "./alignment";
import { roadViewPose } from "./road-view";

/** 3 km due east, chainage 0 to 3000. */
const EAST = alignmentLine(
  [
    [0, 0],
    [3000, 0],
  ],
  0,
  3000,
);

describe("roadViewPose", () => {
  const pose = roadViewPose(EAST, { halfWidthM: 10, heightM: 20, groundAt: () => 0 }, DEFAULT_LENS);
  const [cx, cy, cz] = pose.position;
  const [tx, ty, tz] = pose.target;

  it("looks at the first third of the road, from behind its start", () => {
    expect(tx).toBeGreaterThan(300);
    expect(tx).toBeLessThan(700);
    expect(cx).toBeLessThan(0);
  });

  it("looks along the road at a low angle, a little from the side so the layers' sides show", () => {
    const flat = Math.hypot(tx - cx, tz - cz);
    const elevation = Math.atan2(cy - ty, flat) * (180 / Math.PI);
    expect(elevation).toBeGreaterThan(8);
    expect(elevation).toBeLessThan(30);
    const sideways = Math.abs(Math.atan2(tz - cz, tx - cx)) * (180 / Math.PI);
    expect(sideways).toBeGreaterThan(10);
    expect(sideways).toBeLessThan(45);
  });

  it("rides on the ground under the road", () => {
    const raised = roadViewPose(EAST, { halfWidthM: 10, heightM: 20, groundAt: () => 100 }, DEFAULT_LENS);
    expect(raised.target[1]).toBeCloseTo(ty + 100);
    expect(raised.position[1]).toBeCloseTo(cy + 100);
  });
});
