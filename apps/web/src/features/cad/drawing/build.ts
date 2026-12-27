/**
 * Turns the drawing document into GPU-ready arrays, one batch per layer (ADR 0038): line segments with a colour per
 * vertex, and triangles for fills (ear clipping). Pure functions, so they run in the worker and in tests.
 */
import earcut from "earcut";
import type { CadBox, CadDrawing } from "@pmis/shared";
import { onWhite } from "./palette";

export interface LayerBatch {
  layer: number;
  /** x, y pairs, two vertices per segment. */
  linePositions: Float32Array;
  /** r, g, b bytes per vertex. */
  lineColors: Uint8Array;
  fillPositions: Float32Array;
  fillIndices: Uint32Array;
  fillColors: Uint8Array;
}

/** What the screen keeps of the drawing after the geometry has gone to the GPU. */
export type CadMeta = Omit<CadDrawing, "paths" | "fills">;

export function buildBatches(d: CadDrawing): LayerBatch[] {
  const n = d.layers.length;
  const segCount = new Array<number>(n).fill(0);
  for (const p of d.paths) segCount[p.l] = (segCount[p.l] ?? 0) + Math.max(0, p.p.length / 2 - 1 + (p.c ? 1 : 0));
  const lineLen = segCount.map((c) => c * 4);
  const linePos = lineLen.map((len) => new Float32Array(len));
  const lineCol = lineLen.map((len) => new Uint8Array((len / 2) * 3));
  const lineAt = new Array<number>(n).fill(0);
  const layerRgb = d.layers.map((l) => onWhite(l.color));

  for (const p of d.paths) {
    const l = p.l;
    const pos = linePos[l];
    const col = lineCol[l];
    if (!pos || !col) continue;
    const [r, g, b] = p.rgb ? onWhite(p.rgb) : layerRgb[l]!;
    const pts = p.p;
    const count = pts.length / 2;
    const segs = count - 1 + (p.c ? 1 : 0);
    let at = lineAt[l]!;
    for (let s = 0; s < segs; s++) {
      const a = s * 2;
      const e = ((s + 1) % count) * 2;
      pos[at * 4] = pts[a]!;
      pos[at * 4 + 1] = pts[a + 1]!;
      pos[at * 4 + 2] = pts[e]!;
      pos[at * 4 + 3] = pts[e + 1]!;
      const c = at * 6;
      col[c] = r;
      col[c + 1] = g;
      col[c + 2] = b;
      col[c + 3] = r;
      col[c + 4] = g;
      col[c + 5] = b;
      at++;
    }
    lineAt[l] = at;
  }

  // Fills: ear clipping of each ring, appended per layer.
  const fillParts: { pos: number[]; idx: number[]; col: number[] }[] = d.layers.map(() => ({ pos: [], idx: [], col: [] }));
  for (const f of d.fills) {
    const part = fillParts[f.l];
    if (!part) continue;
    const tri = earcut(f.ring);
    if (!tri.length) continue;
    const base = part.pos.length / 2;
    for (const v of f.ring) part.pos.push(v);
    for (const t of tri) part.idx.push(base + t);
    const [r, g, b] = f.rgb ? onWhite(f.rgb) : layerRgb[f.l]!;
    for (let i = 0; i < f.ring.length / 2; i++) part.col.push(r, g, b);
  }

  const out: LayerBatch[] = [];
  for (let l = 0; l < n; l++) {
    const fp = fillParts[l]!;
    if (!linePos[l]!.length && !fp.pos.length) continue;
    out.push({
      layer: l,
      linePositions: linePos[l]!,
      lineColors: lineCol[l]!,
      fillPositions: new Float32Array(fp.pos),
      fillIndices: new Uint32Array(fp.idx),
      fillColors: new Uint8Array(fp.col),
    });
  }
  return out;
}

export function metaOf(d: CadDrawing): CadMeta {
  const { paths: _paths, fills: _fills, ...meta } = d;
  return meta;
}

/**
 * Keeps the part of a sheet inside `clip` (drawing units): the one plan out of a sheet that holds several. An item is in
 * when its first point is, which is where entities of a plan sit together; `robustExtents`, `areas` and `extents` become
 * the clip box. Without a clip the drawing is returned as it is.
 */
export function clipDrawing(d: CadDrawing, clip: CadBox | null): CadDrawing {
  if (!clip) return d;
  const inside = (x: number, y: number) => x >= clip[0] && x <= clip[2] && y >= clip[1] && y <= clip[3];
  return {
    ...d,
    paths: d.paths.filter((p) => inside(p.p[0]!, p.p[1]!)),
    fills: d.fills.filter((f) => inside(f.ring[0]!, f.ring[1]!)),
    texts: d.texts.filter((t) => inside(t.x, t.y)),
    regions: d.regions.filter((r) => inside(r.ring[0]!, r.ring[1]!)),
    extents: clip,
    robustExtents: clip,
    areas: [clip],
  };
}
