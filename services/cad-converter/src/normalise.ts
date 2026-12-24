/**
 * DXF to CadDrawing v1 (ADR 0037): expands blocks, cuts curves into segments, resolves colours, picks the plan
 * regions and the fit box. Model space only. Anything it cannot draw is counted in `stats.unsupported`, never guessed.
 */
import { createHash } from "node:crypto";
import {
  CAD_DRAWING_VERSION,
  INSUNITS,
  arcPoints,
  boxOf,
  denseAreas,
  unionBox,
  bulgePoints,
  ellipsePoints,
  pointInRing,
  ringArea,
  robustBox,
  type CadDrawing,
  type CadFill,
  type CadPath,
  type CadRegion,
  type CadText,
} from "@pmis/shared";
import { aci, trueColor } from "./aci.js";
import { has, num, nums, parseDxf, str, type Block, type DxfDoc, type Ent } from "./dxf.js";

type M = readonly [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
const mul = (p: M, q: M): M => [
  p[0] * q[0] + p[2] * q[1],
  p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3],
  p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4],
  p[1] * q[4] + p[3] * q[5] + p[5],
];

/** More than this many numbers in paths and fills: the rest is dropped with a warning, so one file cannot fill memory. */
const COORD_BUDGET = 60_000_000;
const MAX_TEXTS = 200_000;
const MAX_REGIONS = 20_000;
const MAX_DEPTH = 8;
const MAX_ARRAY = 2_000;

interface Ctx {
  m: M;
  /** Layer for entities on layer "0" and BYBLOCK colour, set by the INSERT that opened the block. */
  layer: string | null;
  color: string | null;
  depth: number;
}

interface RegionCandidate {
  l: number;
  ring: number[];
  source: CadRegion["source"];
}

export interface NormaliseInput {
  text: string;
  fileName: string;
  format: "dxf" | "dwg";
  release?: string | null;
  converter: string;
}

/** What a region's coordinates are rounded to before they are hashed into its key, in drawing units. */
const KEY_STEP = 0.001;

export function normalise(input: NormaliseInput): CadDrawing {
  const doc = parseDxf(input.text);
  return new Builder(doc, input).run();
}

class Builder {
  private readonly layerIndex = new Map<string, number>();
  private readonly layerNames: string[] = [];
  private readonly layerCount: number[] = [];
  private readonly paths: CadPath[] = [];
  private readonly fills: CadFill[] = [];
  private readonly texts: CadText[] = [];
  private readonly candidates: RegionCandidate[] = [];
  private readonly entityStats: Record<string, number> = {};
  private readonly unsupported: Record<string, number> = {};
  private readonly xrefs: string[] = [];
  private readonly warnings: string[] = [];
  private coords = 0;
  private truncated = false;
  private paperSpace = 0;

  constructor(
    private readonly doc: DxfDoc,
    private readonly input: NormaliseInput,
  ) {}

  run(): CadDrawing {
    const doc = this.doc;
    for (const b of doc.blocks.values()) if (b.xrefPath !== null) this.xrefs.push(b.xrefPath || b.name);
    // Every layer of the table first, so the list is complete and in file order, empty layers included.
    for (const l of doc.layers.values()) this.layerOf(l.name);

    this.entities(doc.ents, { m: ID, layer: null, color: null, depth: 0 }, true);

    const layers = this.layerNames.map((name, i) => {
      const t = doc.layers.get(name);
      const on = !t || (t.color >= 0 && (t.flags & 1) === 0);
      const color = t?.trueColor != null ? trueColor(t.trueColor) : aci(Math.abs(t?.color ?? 7));
      return { name, color, on, entityCount: this.layerCount[i] ?? 0 };
    });

    // One representative point per drawn item decides the fit box and the offset.
    const rep: number[] = [];
    for (const p of this.paths) rep.push(p.p[0]!, p.p[1]!);
    for (const f of this.fills) rep.push(f.ring[0]!, f.ring[1]!);
    for (const t of this.texts) rep.push(t.x, t.y);
    const areaBoxes = denseAreas(rep);
    const robust = unionBox(areaBoxes) ?? robustBox(rep);
    const ox = robust ? Math.round((robust[0] + robust[2]) / 2) : 0;
    const oy = robust ? Math.round((robust[1] + robust[3]) / 2) : 0;

    const regions = this.regions(robust);

    // Make the offset and the rounding part of the document: small numbers, three decimals.
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const shift = (a: number[]) => {
      const out = new Array<number>(a.length);
      for (let i = 0; i < a.length; i += 2) {
        out[i] = r3(a[i]! - ox);
        out[i + 1] = r3(a[i + 1]! - oy);
      }
      return out;
    };
    const paths = this.paths.map((p) => ({ ...p, p: shift(p.p) }));
    const fills = this.fills.map((f) => ({ ...f, ring: shift(f.ring) }));
    const texts = this.texts.map((t) => ({ ...t, x: r3(t.x - ox), y: r3(t.y - oy), h: r3(t.h), r: Math.round(t.r * 10) / 10 }));
    for (const r of regions) r.ring = shift(r.ring);

    const all: number[] = [];
    for (const p of paths) all.push(...boxCorners(boxOf(p.p)));
    for (const f of fills) all.push(...boxCorners(boxOf(f.ring)));
    for (const t of texts) all.push(t.x, t.y);
    const ext = boxOf(all);

    const insunits = this.doc.header.has("$INSUNITS") ? parseInt(this.doc.header.get("$INSUNITS")!, 10) : null;
    const unit = insunits !== null ? INSUNITS[insunits] : undefined;
    if (!unit) this.warnings.push("The drawing does not say which unit it uses. Confirm the unit before relying on sizes.");
    const nUnsupported = Object.values(this.unsupported).reduce((a, b) => a + b, 0);
    if (nUnsupported) {
      const top = Object.entries(this.unsupported)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ");
      this.warnings.push(`Some items are not drawn: ${top}${Object.keys(this.unsupported).length > 4 ? " and more" : ""}.`);
    }
    if (this.paperSpace) this.warnings.push(`${this.paperSpace} items on paper space layouts are not drawn; only model space is shown.`);
    if (this.xrefs.length) this.warnings.push(`This drawing refers to ${this.xrefs.length} other file(s) that are not loaded.`);
    if (this.truncated) this.warnings.push("The drawing is very large; part of it is not shown.");

    return {
      version: CAD_DRAWING_VERSION,
      source: { format: this.input.format, release: this.input.release ?? this.doc.header.get("$ACADVER") ?? null, fileName: this.input.fileName, converter: this.input.converter },
      units: { insunits: unit ? insunits : null, unitName: unit?.name ?? null, metresPerUnit: unit?.metres ?? null },
      offset: [ox, oy],
      extents: ext,
      robustExtents: robust ? [robust[0] - ox, robust[1] - oy, robust[2] - ox, robust[3] - oy].map(r3) as [number, number, number, number] : null,
      areas: areaBoxes.map((b) => b.map((v, i) => r3(v - (i % 2 === 0 ? ox : oy))) as [number, number, number, number]),
      layers,
      paths,
      fills,
      texts,
      regions,
      layouts: this.doc.layouts,
      warnings: this.warnings,
      stats: { entities: this.entityStats, unsupported: this.unsupported, xrefs: this.xrefs },
    };
  }

  // ---- layers and colours ----

  private layerOf(name: string): number {
    let i = this.layerIndex.get(name);
    if (i === undefined) {
      i = this.layerNames.length;
      this.layerIndex.set(name, i);
      this.layerNames.push(name);
      this.layerCount.push(0);
    }
    return i;
  }

  private layerFor(e: Ent, ctx: Ctx): number {
    const name = str(e, 8) ?? "0";
    return this.layerOf(name === "0" && ctx.layer ? ctx.layer : name);
  }

  /** The entity's own colour, or undefined when it follows its layer. */
  private colorOf(e: Ent, ctx: Ctx): string | undefined {
    const tc = e.codes.indexOf(420);
    if (tc >= 0) return trueColor(parseInt(e.vals[tc]!, 10));
    const c = e.codes.indexOf(62);
    if (c < 0) return undefined;
    const n = parseInt(e.vals[c]!, 10);
    if (n === 256) return undefined;
    if (n === 0) return ctx.color ?? undefined;
    return aci(Math.abs(n));
  }

  private count(l: number) {
    this.layerCount[l] = (this.layerCount[l] ?? 0) + 1;
  }

  // ---- output ----

  private path(l: number, pts: number[], closed: boolean, e: Ent, ctx: Ctx, region?: RegionCandidate["source"]) {
    if (pts.length < 4) return;
    if (this.coords + pts.length > COORD_BUDGET) {
      this.truncated = true;
      return;
    }
    const p = transform(ctx.m, pts);
    this.coords += p.length;
    const rgb = this.colorOf(e, ctx);
    this.paths.push({ l, p, ...(closed ? { c: true } : {}), ...(rgb ? { rgb } : {}) });
    this.count(l);
    if (region && closed && p.length >= 6 && this.candidates.length < MAX_REGIONS * 4) this.candidates.push({ l, ring: p, source: region });
  }

  private fill(l: number, ring: number[], e: Ent, ctx: Ctx) {
    if (ring.length < 6) return;
    if (this.coords + ring.length > COORD_BUDGET) {
      this.truncated = true;
      return;
    }
    const r = transform(ctx.m, ring);
    this.coords += r.length;
    const rgb = this.colorOf(e, ctx);
    this.fills.push({ l, ring: r, ...(rgb ? { rgb } : {}) });
    this.count(l);
  }

  private text(l: number, s: string, x: number, y: number, h: number, rot: number, e: Ent, ctx: Ctx, anchor: Anchor = {}, m: M = ctx.m) {
    const clean = s.trim();
    if (!clean || !(h > 0) || this.texts.length >= MAX_TEXTS) return;
    const [tx, ty] = apply(m, x, y);
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const rgb = this.colorOf(e, ctx);
    this.texts.push({ l, s: clean.slice(0, 2000), x: tx, y: ty, h: h * scale, r: rot + (Math.atan2(m[1], m[0]) * 180) / Math.PI, ...anchor, ...(rgb ? { rgb } : {}) });
    this.count(l);
  }

  // ---- entities ----

  private entities(list: Ent[], ctx: Ctx, topLevel: boolean) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      if (this.truncated && this.coords > COORD_BUDGET) return;
      if (topLevel) {
        if (num(e, 67) === 1) {
          this.paperSpace++;
          // Skip the sub-entities (vertices, attributes) that belong to a paper space parent too.
          if (e.type === "POLYLINE" || (e.type === "INSERT" && num(e, 66) === 1)) while (list[i + 1] && list[i + 1]!.type !== "SEQEND") i++;
          continue;
        }
        this.entityStats[e.type] = (this.entityStats[e.type] ?? 0) + 1;
      }
      if (e.type === "POLYLINE") {
        const verts: Ent[] = [];
        while (list[i + 1] && list[i + 1]!.type === "VERTEX") verts.push(list[++i]!);
        if (list[i + 1]?.type === "SEQEND") i++;
        this.polyline(e, verts, ctx);
      } else if (e.type === "INSERT") {
        const attribs: Ent[] = [];
        if (num(e, 66) === 1) {
          while (list[i + 1] && list[i + 1]!.type === "ATTRIB") attribs.push(list[++i]!);
          if (list[i + 1]?.type === "SEQEND") i++;
        }
        this.insert(e, attribs, ctx);
      } else this.entity(e, ctx);
    }
  }

  private entity(e: Ent, ctx: Ctx) {
    const l = () => this.layerFor(e, ctx);
    switch (e.type) {
      case "LINE":
        this.path(l(), [num(e, 10), num(e, 20), num(e, 11), num(e, 21)], false, e, ctx);
        return;
      case "LWPOLYLINE":
        this.lwpolyline(e, ctx);
        return;
      case "ARC": {
        const flip = num(e, 230, 1) < 0;
        const pts = arcPoints(num(e, 10), num(e, 20), num(e, 40), (num(e, 50) * Math.PI) / 180, (num(e, 51) * Math.PI) / 180);
        this.path(l(), flip ? flipX(pts) : pts, false, e, ctx);
        return;
      }
      case "CIRCLE": {
        const pts = arcPoints(num(e, 10), num(e, 20), num(e, 40), 0, Math.PI * 2, Math.PI / 18);
        this.path(l(), num(e, 230, 1) < 0 ? flipX(pts) : pts, true, e, ctx, "circle");
        return;
      }
      case "ELLIPSE": {
        const t0 = num(e, 41, 0);
        const t1 = num(e, 42, Math.PI * 2);
        const full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-6;
        this.path(l(), ellipsePoints(num(e, 10), num(e, 20), num(e, 11), num(e, 21), num(e, 40, 1), t0, t1), full, e, ctx);
        return;
      }
      case "SPLINE": {
        // Through the fit points when the file has them, else along the control points: close enough to see and pick.
        const fx = nums(e, 11);
        const fy = nums(e, 21);
        const cx = fx.length ? fx : nums(e, 10);
        const cy = fx.length ? fy : nums(e, 20);
        const pts: number[] = [];
        for (let k = 0; k < Math.min(cx.length, cy.length); k++) pts.push(cx[k]!, cy[k]!);
        this.path(l(), pts, (num(e, 70) & 1) === 1, e, ctx);
        return;
      }
      case "SOLID":
      case "TRACE": {
        const p = [0, 1, 2, 3].map((k) => [num(e, 10 + k), num(e, 20 + k)] as const);
        const ring = [p[0]!, p[1]!, p[3]!, p[2]!];
        const dedup = ring.filter((q, k) => k === 0 || q[0] !== ring[k - 1]![0] || q[1] !== ring[k - 1]![1]);
        this.fill(l(), num(e, 230, 1) < 0 ? flipX(dedup.flat()) : dedup.flat(), e, ctx);
        return;
      }
      case "3DFACE": {
        const pts = [0, 1, 2, 3].flatMap((k) => [num(e, 10 + k), num(e, 20 + k)]);
        this.path(l(), pts, true, e, ctx);
        return;
      }
      case "LEADER": {
        const xs = nums(e, 10);
        const ys = nums(e, 20);
        const pts: number[] = [];
        for (let k = 0; k < Math.min(xs.length, ys.length); k++) pts.push(xs[k]!, ys[k]!);
        this.path(l(), pts, false, e, ctx);
        return;
      }
      case "TEXT": {
        const t = textAnchor(e, 73);
        // A mirrored text stays readable: it hangs from the mirrored point and runs the other way from it.
        const mirrored = num(e, 230, 1) < 0;
        const anchor: Anchor = mirrored && t.anchor.ax !== "center" ? { ...t.anchor, ax: t.anchor.ax === "right" ? undefined : "right" } : t.anchor;
        this.text(l(), cleanText(str(e, 1) ?? ""), mirrored ? -t.x : t.x, t.y, num(e, 40), mirrored ? -num(e, 50) : num(e, 50), e, ctx, anchor);
        return;
      }
      case "MTEXT": {
        // Groups 3 carry the text in chunks, then group 1 the last piece.
        const chunks: string[] = [];
        for (let k = 0; k < e.codes.length; k++) if (e.codes[k] === 3) chunks.push(e.vals[k]!);
        const body = chunks.join("") + (str(e, 1) ?? "");
        const rot = has(e, 11) ? (Math.atan2(num(e, 21), num(e, 11)) * 180) / Math.PI : num(e, 50);
        this.text(l(), cleanMText(body), num(e, 10), num(e, 20), num(e, 40), rot, e, ctx, mtextAnchor(num(e, 71)));
        return;
      }
      case "HATCH":
        this.hatch(e, ctx);
        return;
      case "DIMENSION": {
        // The picture of a dimension is in its anonymous block; draw that.
        const name = str(e, 2);
        const b = name ? this.doc.blocks.get(name) : undefined;
        if (b && ctx.depth < MAX_DEPTH) this.entities(b.ents, { ...ctx, depth: ctx.depth + 1 }, false);
        else this.bump("DIMENSION");
        return;
      }
      case "VERTEX":
      case "SEQEND":
      case "ATTDEF":
      case "VIEWPORT":
      case "POINT":
        return;
      default:
        this.bump(e.type);
    }
  }

  private bump(type: string) {
    this.unsupported[type] = (this.unsupported[type] ?? 0) + 1;
  }

  private lwpolyline(e: Ent, ctx: Ctx) {
    const flip = num(e, 230, 1) < 0;
    const closed = (num(e, 70) & 1) === 1;
    const xs: number[] = [];
    const ys: number[] = [];
    const bulges: number[] = [];
    for (let k = 0; k < e.codes.length; k++) {
      const c = e.codes[k]!;
      const v = parseFloat(e.vals[k]!);
      if (c === 10) {
        xs.push(flip ? -v : v);
        ys.push(0);
        bulges.push(0);
      } else if (c === 20 && ys.length) ys[ys.length - 1] = v;
      else if (c === 42 && bulges.length) bulges[bulges.length - 1] = flip ? -v : v;
    }
    this.vertices(this.layerFor(e, ctx), xs, ys, bulges, closed, e, ctx);
  }

  private polyline(head: Ent, verts: Ent[], ctx: Ctx) {
    const flags = num(head, 70);
    // Polygon and polyface meshes (16, 64) are 3D surfaces: not drawn.
    if ((flags & 16) !== 0 || (flags & 64) !== 0) {
      this.bump("POLYLINE mesh");
      return;
    }
    const flip = num(head, 230, 1) < 0;
    const xs: number[] = [];
    const ys: number[] = [];
    const bulges: number[] = [];
    for (const v of verts) {
      // Spline frame points (flag 16) are control points of a fitted curve, not part of the line.
      if ((num(v, 70) & 16) !== 0) continue;
      xs.push(flip ? -num(v, 10) : num(v, 10));
      ys.push(num(v, 20));
      bulges.push(flip ? -num(v, 42) : num(v, 42));
    }
    this.vertices(this.layerFor(head, ctx), xs, ys, bulges, (flags & 1) === 1, head, ctx);
  }

  private vertices(l: number, xs: number[], ys: number[], bulges: number[], flagged: boolean, e: Ent, ctx: Ctx) {
    let n = xs.length;
    if (n < 2) return;
    // Many drawings close a room by ending where it began, without the closed flag: take it as closed, within a hair.
    let closed = flagged;
    if (!closed && n > 3) {
      const box = boxOf(xs.flatMap((x, k) => [x, ys[k]!]))!;
      if (Math.hypot(xs[n - 1]! - xs[0]!, ys[n - 1]! - ys[0]!) <= Math.hypot(box[2] - box[0], box[3] - box[1]) * 1e-3) {
        closed = true;
        n -= 1;
      }
    }
    const pts: number[] = [xs[0]!, ys[0]!];
    const last = closed ? n : n - 1;
    for (let k = 0; k < last; k++) {
      const j = (k + 1) % n;
      if (bulges[k]) pts.push(...bulgePoints(xs[k]!, ys[k]!, xs[j]!, ys[j]!, bulges[k]!));
      else if (j !== 0) pts.push(xs[j]!, ys[j]!);
    }
    // A closed ring's last point equals its first through the bulge arc: drop the duplicate.
    if (closed && pts.length > 4 && pts[pts.length - 2] === pts[0] && pts[pts.length - 1] === pts[1]) pts.length -= 2;
    this.path(l, pts, closed, e, ctx, closed ? "polyline" : undefined);
  }

  private hatch(e: Ent, ctx: Ctx) {
    const l = this.layerFor(e, ctx);
    const mirrored = num(e, 230, 1) < 0;
    const solid = num(e, 70) === 1;
    // Walk the boundary paths: 92 starts a path with its type flags.
    const rings: number[][] = [];
    let i = 0;
    const n = e.codes.length;
    const at = (k: number) => e.codes[k];
    while (i < n && at(i) !== 92) i++;
    while (i < n && at(i) === 92) {
      const flags = parseInt(e.vals[i]!, 10);
      i++;
      const ring: number[] = [];
      if ((flags & 2) !== 0) {
        // Polyline path: 72 has bulge, 73 closed, 93 vertex count, then 10, 20 and an optional 42 per vertex.
        let hasBulge = false;
        let count = 0;
        while (i < n && at(i) !== 10 && at(i) !== 92 && at(i) !== 97) {
          if (at(i) === 72) hasBulge = parseInt(e.vals[i]!, 10) !== 0;
          if (at(i) === 93) count = parseInt(e.vals[i]!, 10);
          i++;
        }
        const xs: number[] = [];
        const ys: number[] = [];
        const bs: number[] = [];
        for (let v = 0; v < count && i < n && at(i) === 10; v++) {
          xs.push(parseFloat(e.vals[i]!));
          ys.push(parseFloat(e.vals[i + 1]!));
          i += 2;
          let b = 0;
          if (hasBulge && at(i) === 42) b = parseFloat(e.vals[i++]!);
          bs.push(b);
        }
        const pts: number[] = [xs[0] ?? 0, ys[0] ?? 0];
        for (let k = 0; k < xs.length; k++) {
          const j = (k + 1) % xs.length;
          if (bs[k]) pts.push(...bulgePoints(xs[k]!, ys[k]!, xs[j]!, ys[j]!, bs[k]!));
          else if (j !== 0) pts.push(xs[j]!, ys[j]!);
        }
        rings.push(pts);
      } else {
        // Edge path: 93 edge count, then each edge starts with 72 (1 line, 2 arc, 3 ellipse, 4 spline).
        let edges = 0;
        while (i < n && at(i) !== 72) {
          if (at(i) === 93) edges = parseInt(e.vals[i]!, 10);
          i++;
        }
        for (let k = 0; k < edges && i < n && at(i) === 72; k++) {
          const type = parseInt(e.vals[i]!, 10);
          i++;
          const g: Record<number, number> = {};
          const xs: number[] = [];
          const ys: number[] = [];
          while (i < n && at(i) !== 72 && at(i) !== 97 && at(i) !== 92 && at(i) !== 75 && at(i) !== 76) {
            const c = at(i)!;
            const v = parseFloat(e.vals[i]!);
            if (type === 4 && (c === 10 || c === 20)) (c === 10 ? xs : ys).push(v);
            else g[c] = v;
            i++;
          }
          if (type === 1) ring.push(g[10] ?? 0, g[20] ?? 0, g[11] ?? 0, g[21] ?? 0, -Infinity);
          else if (type === 2) {
            const ccw = (g[73] ?? 1) !== 0;
            const a0 = ((g[50] ?? 0) * Math.PI) / 180;
            const a1 = ((g[51] ?? 360) * Math.PI) / 180;
            // A clockwise edge stores its angles negated: 270 to 360 runs from 90 down to 0.
            ring.push(...(ccw ? arcPoints(g[10] ?? 0, g[20] ?? 0, g[40] ?? 0, a0, a1) : reversePairs(arcPoints(g[10] ?? 0, g[20] ?? 0, g[40] ?? 0, -a1, -a0))), -Infinity);
          } else if (type === 3) {
            const t0 = ((g[50] ?? 0) * Math.PI) / 180;
            const t1 = ((g[51] ?? 360) * Math.PI) / 180;
            const ellipse = (from: number, to: number) => ellipsePoints(g[10] ?? 0, g[20] ?? 0, g[11] ?? 0, g[21] ?? 0, g[40] ?? 1, from, to);
            ring.push(...((g[73] ?? 1) !== 0 ? ellipse(t0, t1) : reversePairs(ellipse(-t1, -t0))), -Infinity);
          } else if (type === 4) {
            for (let q = 0; q < Math.min(xs.length, ys.length); q++) ring.push(xs[q]!, ys[q]!);
            ring.push(-Infinity);
          }
        }
        rings.push(joinEdges(ring));
      }
      // Skip the source boundary object list (97 and 330s) before the next 92.
      while (i < n && at(i) !== 92 && at(i) !== 75) i++;
    }
    for (const raw of rings) {
      const r = mirrored ? flipX(raw) : raw;
      if (r.length < 6) continue;
      if (solid) this.fill(l, r, e, ctx);
      else this.path(l, r, true, e, ctx);
      // The outline of a hatch is also a candidate region.
      if (this.candidates.length < MAX_REGIONS * 4) this.candidates.push({ l, ring: transform(ctx.m, r), source: "hatch" });
    }
  }

  private insert(e: Ent, attribs: Ent[], ctx: Ctx) {
    const name = str(e, 2) ?? "";
    const b: Block | undefined = this.doc.blocks.get(name);
    const layer = this.layerNames[this.layerFor(e, ctx)]!;
    const own = this.colorOf(e, ctx);
    const insertColor = own ?? this.layerColor(layer);
    if (!b || /^\*(paper|model)_space/i.test(name)) {
      if (!b) this.bump("INSERT of a missing block");
      return;
    }
    if (b.xrefPath !== null) return;
    if (ctx.depth >= MAX_DEPTH) {
      this.bump("INSERT nested too deep");
      return;
    }
    const flip = num(e, 230, 1) < 0;
    const sx = (has(e, 41) ? num(e, 41) : 1) * (flip ? -1 : 1);
    const sy = has(e, 42) ? num(e, 42) : 1;
    const rot = (num(e, 50) * Math.PI) / 180;
    const cols = Math.max(1, Math.min(MAX_ARRAY, Math.floor(num(e, 70, 1))));
    const rows = Math.max(1, Math.min(MAX_ARRAY, Math.floor(num(e, 71, 1))));
    const dc = num(e, 44);
    const dr = num(e, 45);
    const total = Math.min(cols * rows, MAX_ARRAY);
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const ix = flip ? -num(e, 10) : num(e, 10);
    const iy = num(e, 20);
    const base: M = [1, 0, 0, 1, -b.basePoint[0], -b.basePoint[1]];
    const inner: Ctx = { m: ID, layer, color: insertColor, depth: ctx.depth + 1 };
    let made = 0;
    for (let r = 0; r < rows && made < total; r++) {
      for (let c = 0; c < cols && made < total; c++, made++) {
        const ox = c * dc;
        const oy = r * dr;
        const local: M = [cos * sx, sin * sx, -sin * sy, cos * sy, ix + cos * ox - sin * oy, iy + sin * ox + cos * oy];
        inner.m = mul(ctx.m, mul(local, base));
        this.entities(b.ents, inner, false);
      }
    }
    for (const a of attribs) {
      if ((num(a, 70) & 1) === 1) continue;
      const t = textAnchor(a, 74);
      this.text(this.layerFor(a, ctx), cleanText(str(a, 1) ?? ""), t.x, t.y, num(a, 40), num(a, 50), a, ctx, t.anchor);
    }
  }

  private layerColor(name: string): string {
    const t = this.doc.layers.get(name);
    return t?.trueColor != null ? trueColor(t.trueColor) : aci(Math.abs(t?.color ?? 7));
  }

  // ---- regions ----

  private regions(robust: readonly [number, number, number, number] | null): CadRegion[] {
    if (!robust || !this.candidates.length) return [];
    const w = robust[2] - robust[0];
    const h = robust[3] - robust[1];
    const diag = Math.hypot(w, h);
    const tol = Math.max(diag * 1e-6, 1e-6);
    const maxArea = w * h * 0.6;
    const seen = new Set<string>();
    const out: (CadRegion & { box: readonly [number, number, number, number] })[] = [];
    for (const c of this.candidates) {
      if (out.length >= MAX_REGIONS) break;
      const area = Math.abs(ringArea(c.ring));
      if (!(area > tol * tol * 100) || area > maxArea) continue;
      const rounded: string[] = [];
      // The key must be the same in every version of the drawing, so its rounding may not depend on the extents.
      for (let i = 0; i < c.ring.length; i++) rounded.push(String(Math.round(c.ring[i]! / KEY_STEP)));
      const key = createHash("sha1").update(`${this.layerNames[c.l]}|${rounded.join(",")}`).digest("hex").slice(0, 12);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, l: c.l, ring: c.ring, area, label: null, source: c.source, box: boxOf(c.ring)! });
    }
    // Label each region with the biggest text whose start lies in it, the smallest region winning for a text.
    const cell = Math.max(w, h) / 64 || 1;
    const grid = new Map<string, number[]>();
    const big: number[] = [];
    const cellOf = (x: number, y: number) => `${Math.floor((x - robust[0]) / cell)},${Math.floor((y - robust[1]) / cell)}`;
    out.forEach((r, idx) => {
      const x0 = Math.floor((r.box[0] - robust[0]) / cell);
      const x1 = Math.floor((r.box[2] - robust[0]) / cell);
      const y0 = Math.floor((r.box[1] - robust[1]) / cell);
      const y1 = Math.floor((r.box[3] - robust[1]) / cell);
      // A region that covers many cells is checked against every text instead of being put in each cell.
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 256) {
        big.push(idx);
        return;
      }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) (grid.get(`${x},${y}`) ?? grid.set(`${x},${y}`, []).get(`${x},${y}`)!).push(idx);
    });
    const best = new Map<number, { h: number; s: string }>();
    for (const t of this.texts) {
      let hit = -1;
      for (const idx of [...(grid.get(cellOf(t.x, t.y)) ?? []), ...big]) {
        const r = out[idx]!;
        if (t.x < r.box[0] || t.x > r.box[2] || t.y < r.box[1] || t.y > r.box[3]) continue;
        // A name never labels an outline smaller than 25 text heights square: furniture and fixtures drawn round a room
        // would otherwise take the room's name from the room itself.
        if (r.area < 25 * t.h * t.h) continue;
        if (!pointInRing(t.x, t.y, r.ring)) continue;
        if (hit < 0 || r.area < out[hit]!.area) hit = idx;
      }
      if (hit >= 0 && (!best.has(hit) || t.h > best.get(hit)!.h)) best.set(hit, { h: t.h, s: t.s });
    }
    return out.map(({ box: _box, ...r }, idx) => ({ ...r, label: best.get(idx)?.s.slice(0, 80) ?? null }));
  }
}

// ---- helpers ----

const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function transform(m: M, pts: number[]): number[] {
  if (m === ID) return pts.slice();
  const out = new Array<number>(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i]!;
    const y = pts[i + 1]!;
    out[i] = m[0] * x + m[2] * y + m[4];
    out[i + 1] = m[1] * x + m[3] * y + m[5];
  }
  return out;
}

const reversePairs = (pts: number[]) => {
  const out: number[] = [];
  for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i]!, pts[i + 1]!);
  return out;
};

const flipX = (pts: number[]) => pts.map((v, i) => (i % 2 === 0 ? -v : v));

const boxCorners = (b: readonly [number, number, number, number] | null): number[] => (b ? [b[0], b[1], b[2], b[3]] : []);

/** Joins hatch edges (separated by -Infinity markers or straight [x0, y0, x1, y1] runs) into one ring of points. */
function joinEdges(raw: number[]): number[] {
  const out: number[] = [];
  const seg: number[] = [];
  const flush = () => {
    for (let i = 0; i + 1 < seg.length; i += 2) {
      const lx = out[out.length - 2];
      const ly = out[out.length - 1];
      if (lx === seg[i] && ly === seg[i + 1]) continue;
      out.push(seg[i]!, seg[i + 1]!);
    }
    seg.length = 0;
  };
  for (const v of raw) {
    if (v === -Infinity) flush();
    else seg.push(v);
  }
  flush();
  return out;
}

type Anchor = { ax?: "center" | "right"; ay?: "middle" | "top" };

/** MTEXT's attachment point (group 71): 1 to 9, left to right along the top, the middle and the bottom. */
function mtextAnchor(point: number): Anchor {
  if (!(point >= 1 && point <= 9)) return { ay: "top" };
  const ax = (["left", "center", "right"] as const)[(point - 1) % 3]!;
  const ay = (["top", "middle", "bottom"] as const)[Math.floor((point - 1) / 3)]!;
  return { ...(ax !== "left" ? { ax } : {}), ...(ay !== "bottom" ? { ay } : {}) };
}

/**
 * Where a TEXT or ATTRIB hangs: group 72 is the horizontal and `vertical` (73 for TEXT, 74 for ATTRIB) the vertical
 * alignment. When either is set, the point is the second one (11, 21), not the insertion point.
 */
function textAnchor(e: Ent, vertical: 73 | 74): { x: number; y: number; anchor: Anchor } {
  const h = num(e, 72);
  const v = num(e, vertical);
  const aligned = (h !== 0 || v !== 0) && has(e, 11);
  const anchor: Anchor = {};
  // 3 and 5 stretch the text between the two points: it starts at the first, like plain text.
  if (!aligned || h === 3 || h === 5) return { x: num(e, 10), y: num(e, 20), anchor };
  if (h === 1 || h === 4) anchor.ax = "center";
  if (h === 2) anchor.ax = "right";
  if (v === 2 || h === 4) anchor.ay = "middle";
  if (v === 3) anchor.ay = "top";
  return { x: num(e, 11), y: num(e, 21), anchor };
}

/** TEXT with the control codes AutoCAD uses for symbols. */
export function cleanText(s: string): string {
  return s
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .replace(/%%[uUoO]/g, "")
    .replace(/%%\d{3}/g, "");
}

/** MTEXT without its formatting codes: fonts, heights, colours, stacking and paragraph breaks. */
export function cleanMText(s: string): string {
  return cleanText(
    s
      // \p...; sets a paragraph's indent and alignment; only the capital \P breaks a line.
      .replace(/\\p[^;]*;/g, "")
      .replace(/\\P/g, "\n")
      .replace(/\\~/g, " ")
      .replace(/\\[fFhHcCqQwWaAtT][^;]*;/g, "")
      .replace(/\\S([^;^/#]*)[/^#]([^;]*);/g, "$1/$2")
      .replace(/\\[LlOoKk]/g, "")
      .replace(/\\([\\{}])/g, "$1")
      .replace(/[{}]/g, ""),
  );
}
