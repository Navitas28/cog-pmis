import { describe, expect, it } from "vitest";
import type { LayerBatch } from "./build";
import { faceAt, silhouette } from "./faces";

/** A batch of segments [x0, y0, x1, y1, ...] on one layer. */
const batch = (layer: number, segs: number[]): LayerBatch => ({ layer, linePositions: new Float32Array(segs), lineColors: new Uint8Array(0), fillPositions: new Float32Array(0), fillIndices: new Uint32Array(0), fillColors: new Uint8Array(0) });
/** Drawing in millimetres: 1000 units a metre. */
const O = { unitsPerMetre: 1000, radiusM: 15, cellM: 0.05 };
const room = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y, x + w, y + h, x + w, y + h, x, y + h, x, y + h, x, y];

describe("faceAt", () => {
  it("finds the room a click is in from four loose lines, to within a cell", () => {
    const r = faceAt([batch(0, room(0, 0, 4000, 3000))], new Set([0]), 2000, 1500, O);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.areaM2).toBeGreaterThan(11.5);
    expect(r.areaM2).toBeLessThan(12.6);
    // A rectangle: four corners.
    expect(r.ring.length / 2).toBe(4);
  });

  it("finds an L-shaped room with six corners", () => {
    const segs = [0, 0, 6000, 0, 6000, 0, 6000, 2000, 6000, 2000, 2000, 2000, 2000, 2000, 2000, 5000, 2000, 5000, 0, 5000, 0, 5000, 0, 0];
    const r = faceAt([batch(0, segs)], new Set([0]), 1000, 1000, O);
    expect(r.ok && r.ring.length / 2).toBe(6);
    expect(r.ok && r.areaM2).toBeGreaterThan(17);
    expect(r.ok && r.areaM2).toBeLessThan(19.5);
  });

  it("works when the lines overshoot their corners or stop short by a hair", () => {
    // Walls cross past each other (a 20 cm overshoot) and one corner is open by 2 cm: a hair, closed by the line width.
    const segs = [-200, 0, 4200, 0, 4000, -200, 4000, 3200, 4200, 3000, -200, 3000, 0, 3200, 0, 20];
    const r = faceAt([batch(0, segs)], new Set([0]), 2000, 1500, O);
    expect(r.ok).toBe(true);
  });

  it("says the room is not closed when a door leaves a gap, and closes it when the gap is allowed", () => {
    // The north wall has a 0.9 m opening.
    const open = [0, 0, 4000, 0, 4000, 0, 4000, 3000, 4000, 3000, 2400, 3000, 1500, 3000, 0, 3000, 0, 3000, 0, 0];
    const refused = faceAt([batch(0, open)], new Set([0]), 2000, 1500, O);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reason).toBe("not_enclosed");
    const closed = faceAt([batch(0, open)], new Set([0]), 2000, 1500, { ...O, gapM: 1.2 });
    expect(closed.ok).toBe(true);
    // The room is about 12 m2, with a door recess at most a hand wide.
    expect(closed.ok && closed.areaM2).toBeGreaterThan(11);
    expect(closed.ok && closed.areaM2).toBeLessThan(13.5);
  });

  it("uses only the chosen layers", () => {
    const walls = batch(0, room(0, 0, 4000, 3000));
    const furniture = batch(1, room(1000, 1000, 500, 500));
    const r = faceAt([walls, furniture], new Set([0]), 500, 500, O);
    expect(r.ok && r.areaM2).toBeGreaterThan(11.5);
    // With the furniture layer too, the click inside the furniture box gets the box.
    const inside = faceAt([walls, furniture], new Set([0, 1]), 1200, 1200, O);
    expect(inside.ok && inside.areaM2).toBeLessThan(0.4);
  });

  it("refuses a click on a wall, and a window with no walls", () => {
    const w = batch(0, room(0, 0, 4000, 3000));
    expect(faceAt([w], new Set([0]), 0, 1500, O)).toMatchObject({ ok: false, reason: "on_wall" });
    expect(faceAt([batch(0, [])], new Set([0]), 0, 0, O)).toMatchObject({ ok: false, reason: "not_enclosed" });
  });
});

describe("silhouette", () => {
  it("outlines a building drawn as rooms with a street of gaps, filling the rooms in", () => {
    // Two rooms side by side, 4 x 3 m each, with a 0.3 m gap in the party wall and in the south wall.
    const segs = [...room(0, 0, 4000, 3000), ...room(4000, 0, 4000, 3000)];
    const r = silhouette([batch(0, segs)], new Set([0]), [-1000, -1000, 9000, 4000], { unitsPerMetre: 1000 });
    expect(r).not.toBeNull();
    expect(r!.areaM2).toBeGreaterThan(22);
    expect(r!.areaM2).toBeLessThan(27.5);
    // A rectangle of eight metres by three.
    expect(r!.ring.length / 2).toBeLessThanOrEqual(6);
  });
  it("keeps an L shape and leaves the notch outside", () => {
    const segs = [0, 0, 6000, 0, 6000, 0, 6000, 2000, 6000, 2000, 2000, 2000, 2000, 2000, 2000, 5000, 2000, 5000, 0, 5000, 0, 5000, 0, 0];
    const r = silhouette([batch(0, segs)], new Set([0]), [-1000, -1000, 7000, 6000], { unitsPerMetre: 1000 });
    expect(r!.areaM2).toBeGreaterThan(20);
    expect(r!.areaM2).toBeLessThan(25);
  });
  it("is null where nothing is drawn", () => {
    expect(silhouette([batch(0, [])], new Set([0]), [0, 0, 1000, 1000], { unitsPerMetre: 1000 })).toBeNull();
  });
});
