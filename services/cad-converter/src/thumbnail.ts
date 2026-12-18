/**
 * A 640 px PNG of a drawing, for lists and for browsers without WebGL. Built from the validated drawing only (no text
 * from the file goes into the SVG), then rasterised by sharp.
 */
import sharp from "sharp";
import type { CadDrawing } from "@pmis/shared";

const SIZE = 640;
/** Past this many segments the picture takes every n-th path: a thumbnail needs no more. */
const MAX_PATHS = 120_000;

export async function thumbnail(d: CadDrawing): Promise<Uint8Array> {
  const box = d.robustExtents ?? d.extents;
  if (!box) return blank();
  const [x0, y0, x1, y1] = box;
  const w = Math.max(x1 - x0, 1e-9);
  const h = Math.max(y1 - y0, 1e-9);
  const scale = (SIZE - 16) / Math.max(w, h);
  const W = Math.max(16, Math.round(w * scale) + 16);
  const H = Math.max(16, Math.round(h * scale) + 16);
  const sx = (x: number) => ((x - x0) * scale + 8).toFixed(1);
  const sy = (y: number) => (H - ((y - y0) * scale + 8)).toFixed(1);
  const visible = d.layers.map((l) => l.on);
  const colour = (rgb: string) => (rgb === "#ffffff" ? "#222222" : rgb);
  const layerColour = d.layers.map((l) => colour(l.color));

  const byColour = new Map<string, string[]>();
  const step = Math.max(1, Math.ceil(d.paths.length / MAX_PATHS));
  for (let i = 0; i < d.paths.length; i += step) {
    const p = d.paths[i]!;
    if (!visible[p.l]) continue;
    const c = p.rgb ? colour(p.rgb) : (layerColour[p.l] ?? "#222222");
    const parts: string[] = [];
    for (let k = 0; k + 1 < p.p.length; k += 2) parts.push(`${k === 0 ? "M" : "L"}${sx(p.p[k]!)} ${sy(p.p[k + 1]!)}`);
    if (p.c) parts.push("Z");
    (byColour.get(c) ?? byColour.set(c, []).get(c)!).push(parts.join(""));
  }
  const fills: string[] = [];
  for (const f of d.fills) {
    if (!visible[f.l]) continue;
    const c = f.rgb ? colour(f.rgb) : (layerColour[f.l] ?? "#222222");
    const pts: string[] = [];
    for (let k = 0; k + 1 < f.ring.length; k += 2) pts.push(`${k === 0 ? "M" : "L"}${sx(f.ring[k]!)} ${sy(f.ring[k + 1]!)}`);
    fills.push(`<path d="${pts.join("")}Z" fill="${c}" fill-opacity="0.5"/>`);
  }
  const strokes = [...byColour].map(([c, ds]) => `<path d="${ds.join("")}" stroke="${c}" fill="none" stroke-width="0.6"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/>${fills.join("")}${strokes.join("")}</svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer());
}

async function blank(): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer());
}
