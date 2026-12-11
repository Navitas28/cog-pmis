/** Geodesic helpers on WGS84 [lon, lat] positions. Spherical Earth; within 0.5% of the ellipsoid, plenty for display. */
export type Pos = [number, number];

const R = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distance(a: Pos, b: Pos): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineLength(coords: Pos[]): number {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += distance(coords[i - 1]!, coords[i]!);
  return s;
}

/** Area of a closed ring in square metres (the spherical excess method also used by Turf). */
export function ringArea(ring: Pos[]): number {
  if (ring.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const lower = ring[i]!;
    const middle = ring[(i + 1) % ring.length]!;
    const upper = ring[(i + 2) % ring.length]!;
    total += (rad(upper[0]) - rad(lower[0])) * Math.sin(rad(middle[1]));
  }
  return Math.abs((total * R * R) / 2);
}

/**
 * The closest point on a polyline to `p`: where it is, how far along the line (metres from the first vertex) and how far
 * from the line. Each segment is flattened around its own latitude, which is exact enough at site scale.
 */
export function nearestOnLine(coords: Pos[], p: Pos): { point: Pos; along: number; offset: number } {
  let best = { point: coords[0]!, along: 0, offset: Infinity };
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const kx = Math.cos(rad((a[1] + b[1]) / 2));
    const ax = a[0] * kx;
    const bx = b[0] * kx;
    const px = p[0] * kx;
    const dx = bx - ax;
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    const q: Pos = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const seg = distance(a, b);
    const off = distance(q, p);
    if (off < best.offset) best = { point: q, along: walked + seg * t, offset: off };
    walked += seg;
  }
  return best;
}

/** The point `metres` along a polyline, clamped to its ends. */
export function pointAlong(coords: Pos[], metres: number): Pos {
  if (metres <= 0) return coords[0]!;
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const seg = distance(a, b);
    if (walked + seg >= metres) {
      const t = seg > 0 ? (metres - walked) / seg : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    walked += seg;
  }
  return coords[coords.length - 1]!;
}

/** Bounds [west, south, east, north] of any nested coordinate array. */
export function boundsOf(coords: unknown): [number, number, number, number] | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const walk = (c: unknown) => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      w = Math.min(w, c[0]);
      e = Math.max(e, c[0]);
      s = Math.min(s, c[1] as number);
      n = Math.max(n, c[1] as number);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(coords);
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

export function formatLength(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 1 : 2)} km` : `${Math.round(m)} m`;
}

export function formatArea(m2: number): string {
  if (m2 >= 1_000_000) return `${(m2 / 1_000_000).toFixed(2)} km²`;
  if (m2 >= 10_000) return `${(m2 / 10_000).toFixed(2)} ha (${Math.round(m2).toLocaleString("en-IN")} m²)`;
  return `${Math.round(m2).toLocaleString("en-IN")} m²`;
}

/** HTML-escapes text placed into map popups, which take HTML strings. */
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The part of a polyline between two distances along it, in metres from the first vertex. */
export function sliceLine(coords: Pos[], from: number, to: number): Pos[] {
  const [a, b] = from <= to ? [from, to] : [to, from];
  const out: Pos[] = [pointAlong(coords, a)];
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    walked += distance(coords[i - 1]!, coords[i]!);
    if (walked > a && walked < b) out.push(coords[i]!);
    if (walked >= b) break;
  }
  out.push(pointAlong(coords, b));
  return out;
}

/** Which side of the line's direction a point lies on, from the segment nearest to it. */
export function sideOf(coords: Pos[], p: Pos, along: number): "left" | "right" {
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const seg = distance(a, b);
    if (walked + seg >= along || i === coords.length - 1) {
      const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      return cross > 0 ? "left" : "right";
    }
    walked += seg;
  }
  return "right";
}

/** Metres per screen pixel at a latitude and zoom (512 px tiles, as MapLibre uses). */
export const metresPerPixel = (lat: number, zoom: number) => (40_075_016.686 * Math.cos(rad(lat))) / (512 * 2 ** zoom);
