import type { SpaceBounds } from "@pmis/shared";
import { decodeTerrarium } from "../geometry/terrain";

/** The elevation tiles MapView's terrain uses (ADR 0009): Terrarium-encoded PNGs, 256 pixels, up to zoom 15. */
export const TERRARIUM_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
/** The satellite imagery MapView falls back to without a MapTiler key (basemaps.ts; licence noted in docs/shortcuts.md). */
export const IMAGERY_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const TILE = 256;
const MAX_ZOOM = 15;
/** The most tiles fetched for one terrain: enough for a 40 km road at zoom 12, few enough to load in a second. */
const MAX_TILES = 16;
const MAX_IMAGERY_TILES = 64;

/** Fractional tile coordinates of a position at a zoom (Web Mercator, the tiles' projection). */
export function tileXY(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n];
}

/** The tiles covering the bounds at a zoom: first and last column and row. */
interface TileRange {
  z: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function rangeAt(bounds: SpaceBounds, z: number): TileRange {
  const [w, s, e, n] = bounds;
  const [x0, y0] = tileXY(w, n, z).map(Math.floor) as [number, number];
  const [x1, y1] = tileXY(e, s, z).map(Math.floor) as [number, number];
  return { z, x0, y0, x1, y1 };
}

const countOf = (r: TileRange) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

/** The deepest zoom whose tiles over the bounds number at most `max`. */
function zoomFor(bounds: SpaceBounds, max: number, maxZoom = MAX_ZOOM): TileRange {
  for (let z = maxZoom; z > 0; z--) {
    const r = rangeAt(bounds, z);
    if (countOf(r) <= max) return r;
  }
  return rangeAt(bounds, 0);
}

const urlOf = (template: string, z: number, x: number, y: number) => template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));

/** A tile's raw pixels, unaltered by colour management (the heights live in the RGB values). */
async function loadPixels(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const res = await fetch(url, { signal, mode: "cors" });
  if (!res.ok) throw new Error(`Tile ${res.status}`);
  return createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}

/** Every tile, or a rejection once all have settled (none left unhandled), the loaded ones released. */
async function allTiles(loads: Promise<ImageBitmap>[]): Promise<ImageBitmap[]> {
  const settled = await Promise.allSettled(loads);
  if (settled.every((s) => s.status === "fulfilled")) return settled.map((s) => s.value);
  for (const s of settled) if (s.status === "fulfilled") s.value.close();
  throw new Error("Tiles failed");
}

function canvasOf(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

/** Heights over a block of tiles: metres per pixel, row by row from the north-west corner of the block. */
export interface HeightField {
  /** Height in metres at a position, bilinear between pixel centres; held at the edge outside the block. */
  at(lon: number, lat: number): number;
}

/** Stitched satellite imagery of the same area, with where a position falls on it (0-1 across, 0-1 down). */
export interface Imagery {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  uvOf(lon: number, lat: number): [number, number];
}

/**
 * Fetches the elevation tiles over the bounds (as many as MAX_TILES allow, at the deepest such zoom) and stitches them
 * into one height field. Rejects when any tile fails, so the caller falls back to a flat ground.
 */
export async function loadHeightField(bounds: SpaceBounds, signal: AbortSignal): Promise<HeightField> {
  const r = zoomFor(bounds, MAX_TILES);
  const cols = r.x1 - r.x0 + 1;
  const rows = r.y1 - r.y0 + 1;
  const width = cols * TILE;
  const height = rows * TILE;
  const heights = new Float32Array(width * height);
  const canvas = canvasOf(TILE, TILE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new Error("No 2D canvas");
  const tiles = [];
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) tiles.push({ x, y, bitmap: loadPixels(urlOf(TERRARIUM_TILES, r.z, x, y), signal) });
  const bitmaps = await allTiles(tiles.map((t) => t.bitmap));
  for (const [i, t] of tiles.entries()) {
    const bitmap = bitmaps[i]!;
    ctx.clearRect(0, 0, TILE, TILE);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const tileHeights = decodeTerrarium(ctx.getImageData(0, 0, TILE, TILE).data, TILE, TILE);
    const ox = (t.x - r.x0) * TILE;
    const oy = (t.y - r.y0) * TILE;
    for (let row = 0; row < TILE; row++) heights.set(tileHeights.subarray(row * TILE, (row + 1) * TILE), (oy + row) * width + ox);
  }
  return {
    at(lon, lat) {
      const [tx, ty] = tileXY(lon, lat, r.z);
      // Pixel centres sit at half a pixel.
      const px = Math.min(width - 1, Math.max(0, (tx - r.x0) * TILE - 0.5));
      const py = Math.min(height - 1, Math.max(0, (ty - r.y0) * TILE - 0.5));
      const x0 = Math.floor(px);
      const y0 = Math.floor(py);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = px - x0;
      const fy = py - y0;
      const h = (x: number, y: number) => heights[y * width + x]!;
      return (h(x0, y0) * (1 - fx) + h(x1, y0) * fx) * (1 - fy) + (h(x0, y1) * (1 - fx) + h(x1, y1) * fx) * fy;
    },
  };
}

/** Fetches satellite imagery over the bounds, stitched into one canvas. Rejects when any tile fails. */
export async function loadImagery(bounds: SpaceBounds, signal: AbortSignal): Promise<Imagery> {
  const r = zoomFor(bounds, MAX_IMAGERY_TILES, 17);
  const cols = r.x1 - r.x0 + 1;
  const rows = r.y1 - r.y0 + 1;
  const canvas = canvasOf(cols * TILE, rows * TILE);
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new Error("No 2D canvas");
  const tiles = [];
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) tiles.push({ x, y, bitmap: loadPixels(urlOf(IMAGERY_TILES, r.z, x, y), signal) });
  const bitmaps = await allTiles(tiles.map((t) => t.bitmap));
  for (const [i, t] of tiles.entries()) {
    const bitmap = bitmaps[i]!;
    ctx.drawImage(bitmap, (t.x - r.x0) * TILE, (t.y - r.y0) * TILE);
    bitmap.close();
  }
  return {
    canvas,
    uvOf(lon, lat) {
      const [tx, ty] = tileXY(lon, lat, r.z);
      return [(tx - r.x0) / cols, (ty - r.y0) / rows];
    },
  };
}
