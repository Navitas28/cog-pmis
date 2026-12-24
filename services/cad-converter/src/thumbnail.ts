/**
 * A 640 px PNG of a drawing, for lists and for browsers without WebGL. Built from the validated drawing only (no text
 * from the file goes into the SVG), then rasterised by sharp.
 */
import sharp from "sharp";
import type { CadDrawing } from "@pmis/shared";

const SIZE = 640;
/** Past this many points the picture takes every n-th path: a thumbnail needs no more. */
const MAX_POINTS = 600_000;
/** Points in one `<path>`: a very long `d` is what the SVG reader refuses. */
const POINTS_PER_PATH = 5_000;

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

  // Per colour, the `d` strings built so far and the points in the last one.
  const byColour = new Map<string, { ds: string[]; points: number }>();
  const total = d.paths.reduce((n, p) => n + p.p.length / 2, 0);
  const step = Math.max(1, Math.ceil(total / MAX_POINTS));
  for (let i = 0; i < d.paths.length; i += step) {
    const p = d.paths[i]!;
    if (!visible[p.l]) continue;
    const c = p.rgb ? colour(p.rgb) : (layerColour[p.l] ?? "#222222");
    const parts: string[] = [];
    for (let k = 0; k + 1 < p.p.length; k += 2) parts.push(`${k === 0 ? "M" : "L"}${sx(p.p[k]!)} ${sy(p.p[k + 1]!)}`);
    if (p.c) parts.push("Z");
    const of = byColour.get(c) ?? byColour.set(c, { ds: [""], points: 0 }).get(c)!;
    if (of.points >= POINTS_PER_PATH) {
      of.ds.push("");
      of.points = 0;
    }
    // One very long line is itself cut into pieces, each starting where the last ended.
    for (let k = 0; k < parts.length; k += POINTS_PER_PATH) {
      const piece = parts.slice(k, k + POINTS_PER_PATH);
      if (k) piece.unshift(parts[k - 1]!.replace("L", "M"));
      if (k) of.ds.push("");
      of.ds[of.ds.length - 1] += piece.join("");
      of.points = k ? piece.length : of.points + piece.length;
    }
  }
  const fills: string[] = [];
  for (const f of d.fills) {
    if (!visible[f.l]) continue;
    const c = f.rgb ? colour(f.rgb) : (layerColour[f.l] ?? "#222222");
    const pts: string[] = [];
    for (let k = 0; k + 1 < f.ring.length; k += 2) pts.push(`${k === 0 ? "M" : "L"}${sx(f.ring[k]!)} ${sy(f.ring[k + 1]!)}`);
    fills.push(`<path d="${pts.join("")}Z" fill="${c}" fill-opacity="0.5"/>`);
  }
  const strokes = [...byColour].flatMap(([c, of]) => of.ds.map((s) => `<path d="${s}" stroke="${c}" fill="none" stroke-width="0.6"/>`));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/>${fills.join("")}${strokes.join("")}</svg>`;
  try {
    return new Uint8Array(await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer());
  } catch {
    // The drawing is good without its picture: a blank one is better than a failed conversion.
    return blank();
  }
}

async function blank(): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer());
}
