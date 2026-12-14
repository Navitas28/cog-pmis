import type { Vec3 } from "../geometry/frame";
import type { CameraPose, Lens, SceneBounds } from "../view-model/camera-presets";
import type { AlignmentLine } from "./alignment";

/** The corridor's cross-section and ground, as the views need them. */
export interface CorridorExtent {
  /** Half the road's width, centreline to outer edge, in metres. */
  halfWidthM: number;
  /** Height of the drawn stack above the ground (exaggerated, peeled), in metres. */
  heightM: number;
  /** Scene height of the ground under the road at a chainage. */
  groundAt: (chainage: number) => number;
}

/** The opening view frames the road's first third, at most this many metres, so the stack is large enough to read. */
const OPENING_SHARE = 1 / 3;
const OPENING_MAX_M = 1200;
/** Degrees the opening view looks down, and turns off the road's line so the layers' sides show. */
const OPENING_ELEVATION_DEG = 16;
const OPENING_SIDEWAYS_DEG = 22;
/** How far back the opening view stands, as a share of the stretch it frames. */
const OPENING_DISTANCE_SHARE = 0.62;
/** Where along the framed stretch the view looks: a little short of its middle, as the far half reads smaller. */
const OPENING_FOCUS_SHARE = 0.45;
/** The canvas shape the distance is tuned at (DEFAULT_LENS). */
const LAPTOP_ASPECT = 1.6;
const DEG = Math.PI / 180;

/** The box around a stretch of road, from samples along it. */
export function stretchBounds(line: AlignmentLine, from: number, to: number, road: CorridorExtent): SceneBounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i <= 32; i++) {
    const c = from + ((to - from) * i) / 32;
    const [x, y] = line.pointAt(c);
    const g = road.groundAt(c);
    min[0] = Math.min(min[0], x - road.halfWidthM);
    max[0] = Math.max(max[0], x + road.halfWidthM);
    min[2] = Math.min(min[2], -y - road.halfWidthM);
    max[2] = Math.max(max[2], -y + road.halfWidthM);
    min[1] = Math.min(min[1], g);
    max[1] = Math.max(max[1], g + road.heightM);
  }
  return { min, max };
}

/**
 * The road's opening 3D view: the first third of the road (1.2 km at most) framed from behind its start, looking along it at a low angle
 * and a little from the side, so the layer stack reads from the first frame instead of a hairline across the site.
 */
export function roadViewPose(line: AlignmentLine, road: CorridorExtent, lens: Lens): CameraPose {
  const from = line.startChainage;
  const to = from + Math.min(OPENING_MAX_M, (line.endChainage - from) * OPENING_SHARE);
  const [ax, ay] = line.pointAt(from);
  const [bx, by] = line.pointAt(to);
  const len = Math.hypot(bx - ax, by - ay) || 1;
  // Back along the road in scene axes (x east, z south), turned a little to the side.
  const hx = -(bx - ax) / len;
  const hz = (by - ay) / len;
  const turn = OPENING_SIDEWAYS_DEG * DEG;
  const sx = hx * Math.cos(turn) - hz * Math.sin(turn);
  const sz = hx * Math.sin(turn) + hz * Math.cos(turn);
  const up = OPENING_ELEVATION_DEG * DEG;
  const back: Vec3 = [sx * Math.cos(up), Math.sin(up), sz * Math.cos(up)];
  // Look at a point a little short of the stretch's middle, from far enough back that the stretch fills the view's
  // depth (a box fit would back off for the near corners and show the whole road again).
  const focus = from + (to - from) * OPENING_FOCUS_SHARE;
  const [fx, fy] = line.pointAt(focus);
  const target: Vec3 = [fx, road.groundAt(focus) + road.heightM / 2, -fy];
  // A canvas narrower than a laptop's stands back further, so the stretch still fits across.
  const distance = (to - from) * OPENING_DISTANCE_SHARE * Math.max(1, LAPTOP_ASPECT / lens.aspect);
  return { target, position: [target[0] + back[0] * distance, target[1] + back[1] * distance, target[2] + back[2] * distance] };
}
