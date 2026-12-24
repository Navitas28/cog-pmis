import { describe, expect, it } from "vitest";
import type { LayerBatch } from "../drawing/build";
import { wallPositions } from "./wall-geometry";

const batch = (layer: number, lines: number[]): LayerBatch => ({ layer, linePositions: new Float32Array(lines), lineColors: new Uint8Array(), fillPositions: new Float32Array(), fillIndices: new Uint32Array(), fillColors: new Uint8Array() });

describe("walls raised from a plan", () => {
  it("makes one upright face for each line on a wall layer, at the height asked", () => {
    const got = wallPositions([batch(0, [0, 0, 4000, 0]), batch(1, [0, 0, 0, 4000])], ["WALL", "DIMENSION"], 0.001)!;
    expect(got.length).toBe(18);
    expect(Math.max(...got.filter((_, i) => i % 3 === 2))).toBe(1200);
  });

  it("leaves out ticks, and a plan without wall lines has no walls", () => {
    expect(wallPositions([batch(0, [0, 0, 20, 0])], ["WALL"], 0.001)).toBeNull();
    expect(wallPositions([batch(0, [0, 0, 4000, 0])], ["TEXT"], 0.001)).toBeNull();
  });
});
