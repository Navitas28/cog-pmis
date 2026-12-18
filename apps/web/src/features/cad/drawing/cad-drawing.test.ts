import { describe, expect, it } from "vitest";
import { CAD_DRAWING_VERSION, type CadDrawing } from "@pmis/shared";
import { buildBatches, clipDrawing, metaOf } from "./build";
import { fitBox, fitView } from "./fit";
import { onWhite } from "./palette";
import { RegionIndex } from "./pick";

const drawing = (over: Partial<CadDrawing> = {}): CadDrawing => ({
  version: CAD_DRAWING_VERSION,
  source: { format: "dxf", release: null, fileName: "a.dxf", converter: "t" },
  units: { insunits: null, unitName: null, metresPerUnit: null },
  offset: [0, 0],
  extents: [0, 0, 10, 10],
  robustExtents: [0, 0, 10, 10],
  areas: [],
  layers: [
    { name: "A", color: "#ff0000", on: true, entityCount: 2 },
    { name: "B", color: "#ffffff", on: true, entityCount: 1 },
  ],
  paths: [],
  fills: [],
  texts: [],
  regions: [],
  layouts: [],
  warnings: [],
  stats: { entities: {}, unsupported: {}, xrefs: [] },
  ...over,
});

describe("buildBatches", () => {
  it("makes one segment per pair of points and closes a closed path", () => {
    const [a] = buildBatches(drawing({ paths: [{ l: 0, p: [0, 0, 10, 0, 10, 10] }, { l: 0, p: [0, 0, 5, 0, 5, 5], c: true }] }));
    // 2 segments + 3 segments
    expect(a!.linePositions.length).toBe(5 * 4);
    // The closing segment of the second path returns to its first point.
    expect([...a!.linePositions.slice(16, 20)]).toEqual([5, 5, 0, 0]);
    expect(a!.lineColors.length).toBe(5 * 6);
    expect([...a!.lineColors.slice(0, 3)]).toEqual([255, 0, 0]);
  });

  it("skips layers with nothing and keeps the layer index", () => {
    const batches = buildBatches(drawing({ paths: [{ l: 1, p: [0, 0, 1, 1] }] }));
    expect(batches.map((b) => b.layer)).toEqual([1]);
  });

  it("gives an own colour to a path and triangulates a fill", () => {
    const [a] = buildBatches(drawing({ paths: [{ l: 0, p: [0, 0, 1, 1], rgb: "#0000ff" }], fills: [{ l: 0, ring: [0, 0, 4, 0, 4, 4, 0, 4] }] }));
    expect([...a!.lineColors.slice(0, 3)]).toEqual([0, 0, 255]);
    expect(a!.fillIndices.length).toBe(6);
    expect(a!.fillPositions.length).toBe(8);
    expect(a!.fillColors.length).toBe(12);
  });

  it("leaves the geometry out of the meta", () => {
    const meta = metaOf(drawing({ paths: [{ l: 0, p: [0, 0, 1, 1] }] })) as Record<string, unknown>;
    expect(meta.paths).toBeUndefined();
    expect(meta.layers).toHaveLength(2);
  });
});

describe("onWhite", () => {
  it("turns white into near black and darkens light colours", () => {
    expect(onWhite("#ffffff")).toEqual([34, 34, 34]);
    const [r, g, b] = onWhite("#ffff00");
    expect(r).toBeLessThan(200);
    expect(b).toBe(0);
    expect(r).toBe(g);
  });
  it("leaves dark colours alone", () => {
    expect(onWhite("#0000ff")).toEqual([0, 0, 255]);
  });
});

describe("fit", () => {
  it("fits the box whole with a margin, centred", () => {
    const v = fitView([0, 0, 200, 100], 1000, 500, 0);
    expect(v).toEqual({ cx: 100, cy: 50, zoom: 5 });
    const padded = fitView([0, 0, 200, 100], 1000, 500, 0.1);
    expect(padded.zoom).toBeCloseTo(5 / 1.2);
  });
  it("is limited by the tighter side", () => {
    expect(fitView([0, 0, 100, 400], 1000, 400, 0).zoom).toBe(1);
  });
  it("shows the robust box, not the stray extents", () => {
    expect(fitBox({ robustExtents: [0, 0, 10, 10], extents: [0, 0, 1e7, 1e7] })).toEqual([0, 0, 10, 10]);
    expect(fitBox({ robustExtents: null, extents: [1, 1, 2, 2] })).toEqual([1, 1, 2, 2]);
    expect(fitBox({ robustExtents: null, extents: null })).toEqual([-100, -100, 100, 100]);
  });
});

describe("RegionIndex", () => {
  const region = (key: string, ring: number[], area: number) => ({ key, l: 0, ring, area, label: key, source: "polyline" as const });
  const idx = new RegionIndex([region("floor", [0, 0, 100, 0, 100, 100, 0, 100], 10000), region("room", [10, 10, 30, 10, 30, 30, 10, 30], 400)], [0, 0, 100, 100]);
  it("picks the smallest region that holds the point", () => {
    expect(idx.at(20, 20)?.key).toBe("room");
    expect(idx.at(60, 60)?.key).toBe("floor");
  });
  it("finds nothing outside every region", () => {
    expect(idx.at(500, 500)).toBeNull();
  });
});

describe("clipDrawing", () => {
  it("keeps what starts inside the box and sets the fit to the box", () => {
    const d = clipDrawing(
      drawing({ paths: [{ l: 0, p: [1, 1, 2, 2] }, { l: 0, p: [500, 500, 600, 600] }], texts: [{ l: 0, s: "in", x: 3, y: 3, h: 1, r: 0 }, { l: 0, s: "out", x: 900, y: 900, h: 1, r: 0 }] }),
      [0, 0, 10, 10],
    );
    expect(d.paths).toHaveLength(1);
    expect(d.texts.map((t) => t.s)).toEqual(["in"]);
    expect(d.robustExtents).toEqual([0, 0, 10, 10]);
  });
  it("returns the drawing itself without a clip", () => {
    const d = drawing();
    expect(clipDrawing(d, null)).toBe(d);
  });
});
