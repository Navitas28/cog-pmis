import { describe, expect, it } from "vitest";
import type { Vec3 } from "../geometry/frame";
import { CAMERA_PRESETS } from "./types";
import { cameraPreset, type CameraPose, type SceneBounds } from "./camera-presets";

// A tower about 40 m east-west, 18 m north-south and 33 m tall, off the origin.
const bounds: SceneBounds = { min: [-20, -3.3, -9], max: [20, 30.6, 9] };
const centre: Vec3 = [0, 13.65, 0];
const lens = { fovDeg: 35, aspect: 1.6 };

/** Every corner of the bounds in the camera's view, as a share of the half frame (1 = on the edge). */
function frameShares(pose: CameraPose): number[] {
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a: Vec3): Vec3 => a.map((x) => x / Math.hypot(...a)) as Vec3;
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const forward = norm(sub(pose.target, pose.position));
  const right = norm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const tanV = Math.tan((lens.fovDeg * Math.PI) / 360);
  const tanH = tanV * lens.aspect;
  const shares: number[] = [];
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const v = sub([x, y, z], pose.position);
        const depth = dot(v, forward);
        shares.push(Math.max(Math.abs(dot(v, up)) / (depth * tanV), Math.abs(dot(v, right)) / (depth * tanH)));
      }
  return shares;
}

describe("cameraPreset", () => {
  it.each(CAMERA_PRESETS)("%s looks at the centre of the bounds and fits them with a margin, snugly", (name) => {
    const pose = cameraPreset(name, bounds, lens);
    pose.target.forEach((t, i) => expect(t).toBeCloseTo(centre[i]!));
    const shares = frameShares(pose);
    expect(Math.max(...shares)).toBeLessThan(0.9);
    expect(Math.max(...shares)).toBeGreaterThan(0.7);
  });

  it("top looks straight down with north up", () => {
    const { position } = cameraPreset("top", bounds, lens);
    expect(position[0]).toBeCloseTo(0);
    expect(position[1]).toBeGreaterThan(bounds.max[1]);
    // A hair south of the centre, so the view is not degenerate and north is up on screen.
    expect(position[2]).toBeGreaterThan(0);
    expect(position[2]).toBeLessThan(0.05);
  });

  it("south and east stand on their side, nearly level", () => {
    const south = cameraPreset("south", bounds, lens).position;
    expect(south[0]).toBeCloseTo(0);
    expect(south[2]).toBeGreaterThan(bounds.max[2]);
    expect(Math.abs(south[1] - centre[1]) / south[2]).toBeLessThan(0.15);
    const east = cameraPreset("east", bounds, lens).position;
    expect(east[2]).toBeCloseTo(0);
    expect(east[0]).toBeGreaterThan(bounds.max[0]);
  });

  it("3d looks down from the south-east", () => {
    const { position } = cameraPreset("3d", bounds, lens);
    expect(position[0]).toBeGreaterThan(bounds.max[0]);
    expect(position[2]).toBeGreaterThan(bounds.max[2]);
    expect(position[1]).toBeGreaterThan(bounds.max[1]);
  });
});
