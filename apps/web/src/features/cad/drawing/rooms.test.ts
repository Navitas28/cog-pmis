import { describe, expect, it } from "vitest";
import type { LayerBatch } from "./build";
import { proposeRooms } from "./rooms";

const walls = (segs: number[]): LayerBatch => ({ layer: 0, linePositions: new Float32Array(segs), lineColors: new Uint8Array(0), fillPositions: new Float32Array(0), fillIndices: new Uint32Array(0), fillColors: new Uint8Array(0) });
const room = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y, x + w, y + h, x + w, y + h, x, y + h, x, y + h, x, y];

describe("proposeRooms", () => {
  // Two rooms side by side, in millimetres.
  const batches = [walls([...room(0, 0, 4000, 3000), ...room(4000, 0, 5000, 3000)])];
  const find = (text: { x: number; y: number; ax?: "right"; ay?: "top" }) => proposeRooms(batches, new Set([0]), [{ s: "Kitchen", h: 200, ...text }], [0, 0, 9000, 3000], 0.001, ["kitchen"]);

  it("takes the room the word stands in, however the text is anchored", () => {
    // Right and top aligned: the word runs left and down from a point just inside the neighbouring room.
    const aligned = find({ x: 4100, y: 1600, ax: "right", ay: "top" });
    expect(aligned).toHaveLength(1);
    expect(aligned[0]!.areaM2).toBeLessThan(13);
    expect(find({ x: 4500, y: 1500 })[0]!.areaM2).toBeGreaterThan(13);
  });
});
