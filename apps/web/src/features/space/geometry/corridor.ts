import type { CrossSection, SpaceLane } from "@pmis/shared";
import type { LocalPoint } from "./frame";

/**
 * A strip of the cross-section swept along the alignment as a closed solid (top, bottom, both sides and both ends),
 * ready for an indexed BufferGeometry. Positions are scene metres (x east, y up, z south). `u` of each vertex is its
 * chainage in metres, so a coverage texture indexed by chainage colours it; `v` runs across the strip from 0 to 1.
 *
 * Each face has its own vertices, so computeVertexNormals gives hard edges between faces and smooth faces along the
 * line. A ribbon of an alignment with N distinct points has 8N + 8 vertices and 24(N - 1) + 12 indices.
 */
export interface Ribbon {
  positions: Float32Array;
  uvs: Float32Array;
  /** Scene x and z of the centreline point each vertex is offset from, so a view can widen the road about its line. */
  centres: Float32Array;
  indices: Uint32Array;
}

/**
 * One pavement layer on one lane side. The ribbon covers the carriageway and the shoulder outside it: `v` is 0 at the
 * median edge, `carriagewayV` where the carriageway meets the shoulder, and 1 at the outer edge.
 */
export interface LayerRibbon extends Ribbon {
  layer: string;
  lane: SpaceLane;
  carriagewayV: number;
}

export interface CorridorOptions {
  /**
   * Vertical exaggeration: every layer is drawn this many times its thickness (1, the default, is true thickness). A
   * view that animates the exaggeration can instead sweep at 1 and scale the meshes on y: the formation is at y = 0.
   */
  exaggeration?: number;
}

/** A turn sharper than this (cosine of 120 degrees) at one point is the line doubling back, not a bend. */
const DOUBLE_BACK_COS = -0.5;
/** The longest a miter may grow, as a multiple of the offset: sharper bends are cut short instead of spiking out. */
const MITER_LIMIT = 2;

/** The centreline ready to offset: distinct points, their chainage, and the miter vector to the left at each. */
interface Rail {
  count: number;
  x: Float64Array;
  y: Float64Array;
  chainage: Float64Array;
  /** Left of travel, scaled so an offset of w along it lies w from both adjoining segments (clamped). */
  mx: Float64Array;
  my: Float64Array;
}

/**
 * The centreline as it is swept: repeated points skipped, and any point where the line doubles back (turns more than
 * 120 degrees at one point: a spike, or a way joined the wrong way round in the source data) left out until none
 * remains, each kept point with its chainage in proportion along the line as drawn (start at the first point, end at the
 * last, as the API measures it). Null when the line has no length. Everything placed along the road uses this line, so
 * markers, labels and the camera sit on the road as drawn.
 */
export function sweptLine(line: LocalPoint[], startChainage: number, endChainage: number): { points: LocalPoint[]; chainages: number[] } | null {
  const pts: LocalPoint[] = [];
  for (const p of line) {
    const last = pts[pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  if (pts.length < 2) return null;
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const length = along[pts.length - 1]!;
  if (!(length > 0)) return null;
  const chainageOf = (i: number) => (i === pts.length - 1 ? endChainage : startChainage + ((endChainage - startChainage) * along[i]!) / length);

  const kept = pts.map((_, i) => i);
  for (let changed = true; changed; ) {
    changed = false;
    for (let k = 1; k < kept.length - 1; k++) {
      const [p, q, r] = [pts[kept[k - 1]!]!, pts[kept[k]!]!, pts[kept[k + 1]!]!];
      const [ix, iy, ox, oy] = [q[0] - p[0], q[1] - p[1], r[0] - q[0], r[1] - q[1]];
      if (ix * ox + iy * oy < DOUBLE_BACK_COS * Math.hypot(ix, iy) * Math.hypot(ox, oy)) {
        kept.splice(k, 1);
        changed = true;
        k--;
      }
    }
  }
  return { points: kept.map((i) => pts[i]!), chainages: kept.map(chainageOf) };
}

function railOf(line: LocalPoint[], startChainage: number, endChainage: number): Rail | null {
  const swept = sweptLine(line, startChainage, endChainage);
  if (!swept) return null;
  const count = swept.points.length;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  const chainage = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    x[k] = swept.points[k]![0];
    y[k] = swept.points[k]![1];
    chainage[k] = swept.chainages[k]!;
  }

  // Left normal of each segment.
  const nx = new Float64Array(count - 1);
  const ny = new Float64Array(count - 1);
  for (let i = 0; i < count - 1; i++) {
    const len = Math.hypot(x[i + 1]! - x[i]!, y[i + 1]! - y[i]!);
    nx[i] = -(y[i + 1]! - y[i]!) / len;
    ny[i] = (x[i + 1]! - x[i]!) / len;
  }

  const mx = new Float64Array(count);
  const my = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 2, i);
    let sx = nx[a]! + nx[b]!;
    let sy = ny[a]! + ny[b]!;
    const len = Math.hypot(sx, sy);
    if (len < 1e-9) {
      // The line turns straight back: no miter, the offset follows the outgoing segment.
      mx[i] = nx[b]!;
      my[i] = ny[b]!;
      continue;
    }
    sx /= len;
    sy /= len;
    const scale = Math.min(MITER_LIMIT, 1 / (sx * nx[b]! + sy * ny[b]!));
    mx[i] = sx * scale;
    my[i] = sy * scale;
  }
  return { count, x, y, chainage, mx, my };
}

/**
 * The two edges of a face, `a` and `b` left of the centreline (mitered). On a bend tighter than an offset the face
 * would fold over itself: a step whose quad would turn upside down holds the inner edge still at its last point (the
 * inner edge is clipped), or both edges when that is not enough, so faces there collapse to nothing rather than flip,
 * and the edges pick up again once the road has come round.
 */
function edgeRails(rail: Rail, a: number, b: number): { ax: Float64Array; ay: Float64Array; bx: Float64Array; by: Float64Array; aFrom: Int32Array; bFrom: Int32Array } {
  const n = rail.count;
  // The rail point each edge point was offset from (a held point keeps its own), for the centres.
  const aFrom = new Int32Array(n);
  const bFrom = new Int32Array(n);
  const ax = new Float64Array(n);
  const ay = new Float64Array(n);
  const bx = new Float64Array(n);
  const by = new Float64Array(n);
  // Seen from above, both triangles of a step's quad (a0, b0, a1) and (b0, b1, a1) turn clockwise when b is left of a,
  // and anticlockwise when it is right.
  const side = b > a ? 1 : -1;
  const turn = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const flipped = (i: number) =>
    turn(ax[i - 1]!, ay[i - 1]!, bx[i - 1]!, by[i - 1]!, ax[i]!, ay[i]!) * side > 1e-9 || turn(bx[i - 1]!, by[i - 1]!, bx[i]!, by[i]!, ax[i]!, ay[i]!) * side > 1e-9;
  for (let i = 0; i < n; i++) {
    ax[i] = rail.x[i]! + rail.mx[i]! * a;
    ay[i] = rail.y[i]! + rail.my[i]! * a;
    bx[i] = rail.x[i]! + rail.mx[i]! * b;
    by[i] = rail.y[i]! + rail.my[i]! * b;
    aFrom[i] = i;
    bFrom[i] = i;
    if (i === 0 || !flipped(i)) continue;
    const holdA = () => {
      ax[i] = ax[i - 1]!;
      ay[i] = ay[i - 1]!;
      aFrom[i] = aFrom[i - 1]!;
    };
    holdA();
    if (!flipped(i)) continue;
    ax[i] = rail.x[i]! + rail.mx[i]! * a;
    ay[i] = rail.y[i]! + rail.my[i]! * a;
    aFrom[i] = i;
    bx[i] = bx[i - 1]!;
    by[i] = by[i - 1]!;
    bFrom[i] = bFrom[i - 1]!;
    if (!flipped(i)) continue;
    holdA();
  }
  return { ax, ay, bx, by, aFrom, bFrom };
}

/** One rail of a face along the line: its offset left of the centreline, its height and its `v`. */
type Edge = [offset: number, height: number, v: number];

/**
 * A closed solid between two offsets left of the centreline (`a` to `b`, either sign, `v` 0 at `a` and 1 at `b`), from
 * `bottom` to `top`. Winding is counter-clockwise seen from outside (three.js front faces), whichever side `b` is.
 */
function solid(rail: Rail, a: number, b: number, bottom: number, top: number): Ribbon {
  const n = rail.count;
  const vertexCount = 8 * n + 8;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const centres = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(24 * (n - 1) + 12);
  const s = b > a ? 1 : -1;
  let vi = 0;
  let ii = 0;
  const { ax, ay, bx, by, aFrom, bFrom } = edgeRails(rail, a, b);

  const put = (i: number, [offset, height, v]: Edge) => {
    const atA = offset === a;
    positions[vi * 3] = atA ? ax[i]! : bx[i]!;
    positions[vi * 3 + 1] = height;
    positions[vi * 3 + 2] = -(atA ? ay[i]! : by[i]!);
    uvs[vi * 2] = rail.chainage[i]!;
    uvs[vi * 2 + 1] = v;
    const from = atA ? aFrom[i]! : bFrom[i]!;
    centres[vi * 2] = rail.x[from]!;
    centres[vi * 2 + 1] = -rail.y[from]!;
    vi++;
  };

  // With d the direction of travel, L left and U up, the quad (A_i, B_i, A_i+1) faces (B - A) x d. The flips below
  // turn each face outwards: worked out from d x L = U, U x d = L.
  const faces: [Edge, Edge, boolean][] = [
    [[a, top, 0], [b, top, 1], s > 0], // top, faces up
    [[a, bottom, 0], [b, bottom, 1], s < 0], // bottom, faces down
    [[a, bottom, 0], [a, top, 0], s > 0], // side at a, faces away from b
    [[b, bottom, 1], [b, top, 1], s < 0], // side at b, faces away from a
  ];
  for (const [ea, eb, flip] of faces) {
    const base = vi;
    for (let i = 0; i < n; i++) {
      put(i, ea);
      put(i, eb);
    }
    for (let i = 0; i < n - 1; i++) {
      const a0 = base + 2 * i;
      const b0 = a0 + 1;
      const a1 = a0 + 2;
      const b1 = a0 + 3;
      indices[ii++] = a0;
      indices[ii++] = flip ? a1 : b0;
      indices[ii++] = flip ? b0 : a1;
      indices[ii++] = b0;
      indices[ii++] = flip ? a1 : b1;
      indices[ii++] = flip ? b1 : a1;
    }
  }

  // End caps: the quad (a bottom, b bottom, b top, a top) faces s x d; the start faces back, the end forward.
  for (const [i, flip] of [
    [0, s > 0],
    [n - 1, s < 0],
  ] as const) {
    const base = vi;
    put(i, [a, bottom, 0]);
    put(i, [b, bottom, 1]);
    put(i, [b, top, 1]);
    put(i, [a, top, 0]);
    if (flip) indices.set([base, base + 2, base + 1, base, base + 3, base + 2], ii);
    else indices.set([base, base + 1, base + 2, base, base + 2, base + 3], ii);
    ii += 6;
  }
  return { positions, uvs, centres, indices };
}

/**
 * Sweeps the cross-section along the alignment (in local metres, in chainage order from `startChainage` to
 * `endChainage`, chainage in proportion along the line): one ribbon per layer and lane, layers stacked bottom up from
 * the formation level at y = 0, lhs left of the direction of travel.
 *
 * Ribbons come layer by layer in the cross-section's order (bottom up), lhs then rhs within a layer: the ribbon of
 * layer k and lane j is at index 2k + j (lhs 0, rhs 1). Each spans from the median edge (half the median width from
 * the centreline) over the carriageway and the shoulder. The median is not in this list: it carries no coverage, so
 * sweepMedian gives it as one neutral solid. Joins are mitered, the miter held to twice the offset on sharp bends.
 * Empty when the line has no length.
 */
export function sweepCorridor(alignmentLocal: LocalPoint[], startChainage: number, endChainage: number, crossSection: CrossSection, options: CorridorOptions = {}): LayerRibbon[] {
  const rail = railOf(alignmentLocal, startChainage, endChainage);
  if (!rail) return [];
  const exaggeration = options.exaggeration ?? 1;
  const inner = crossSection.medianWidthM / 2;
  const width = crossSection.carriagewayWidthM + crossSection.shoulderWidthM;
  const carriagewayV = crossSection.carriagewayWidthM / width;
  const ribbons: LayerRibbon[] = [];
  let bottom = 0;
  for (const { layer, thicknessM } of crossSection.layers) {
    const top = bottom + thicknessM * exaggeration;
    ribbons.push({ layer, lane: "lhs", carriagewayV, ...solid(rail, inner, inner + width, bottom, top) });
    ribbons.push({ layer, lane: "rhs", carriagewayV, ...solid(rail, -inner, -(inner + width), bottom, top) });
    bottom = top;
  }
  return ribbons;
}

/**
 * The median as one neutral solid along the alignment: centred on the centreline, its width the cross-section's median
 * width, from the formation (y = 0) to the top of the layer stack. `v` runs from the rhs edge (0) to the lhs edge (1).
 * Null for an undivided road (median width 0) or a line without length.
 */
export function sweepMedian(alignmentLocal: LocalPoint[], startChainage: number, endChainage: number, crossSection: CrossSection, options: CorridorOptions = {}): Ribbon | null {
  const half = crossSection.medianWidthM / 2;
  const rail = half > 0 ? railOf(alignmentLocal, startChainage, endChainage) : null;
  if (!rail) return null;
  const height = crossSection.layers.reduce((sum, l) => sum + l.thicknessM, 0) * (options.exaggeration ?? 1);
  return solid(rail, -half, half, 0, height);
}
