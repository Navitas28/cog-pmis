import type { Vec3 } from "../geometry/frame";
import type { CameraPresetName } from "./types";

/** An axis-aligned box in scene metres. */
export interface SceneBounds {
  min: Vec3;
  max: Vec3;
}

/** Where the camera stands and what it looks at. */
export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

/** The camera's vertical field of view in degrees and its width over height. */
export interface Lens {
  fovDeg: number;
  aspect: number;
}

/** The scene camera's lens (Scene.tsx) at a laptop's canvas shape. */
export const DEFAULT_LENS: Lens = { fovDeg: 35, aspect: 1.6 };

/** Room around the framed bounds: the farthest corner sits at 1 / MARGIN of the half frame, clear of labels and chrome. */
const MARGIN = 1.3;

const DEG = Math.PI / 180;

/**
 * Directions from the target to the camera, by azimuth from the south towards the east and elevation above level.
 * 3d: a three-quarter view from the south-east; top: straight down (a hair to the south, so north is up on screen);
 * south and east: nearly level elevations, tipped a little so the ground still reads.
 */
const VIEWS: Record<CameraPresetName, { azimuth: number; elevation: number }> = {
  "3d": { azimuth: 40, elevation: 28 },
  top: { azimuth: 0, elevation: 89.99 },
  south: { azimuth: 0, elevation: 6 },
  east: { azimuth: 90, elevation: 6 },
};

/**
 * The pose of a named view that frames the bounds fully, looking at their centre: every corner of the box falls inside
 * the frame with a margin, and the camera stands no farther than it must.
 */
export function cameraPreset(name: CameraPresetName, bounds: SceneBounds, lens: Lens = DEFAULT_LENS): CameraPose {
  const { azimuth, elevation } = VIEWS[name];
  const back: Vec3 = [Math.sin(azimuth * DEG) * Math.cos(elevation * DEG), Math.sin(elevation * DEG), Math.cos(azimuth * DEG) * Math.cos(elevation * DEG)];
  return frameBounds(back, bounds, lens);
}

/**
 * The pose looking along -`back` (a unit vector from the target to the camera) at the centre of the bounds, as close
 * as it can stand with every corner inside the frame with the margin. Also used to fly to a selection from the current
 * viewing direction.
 */
export function frameBounds(back: Vec3, bounds: SceneBounds, lens: Lens = DEFAULT_LENS): CameraPose {
  const target: Vec3 = [0, 1, 2].map((i) => (bounds.min[i]! + bounds.max[i]!) / 2) as Vec3;
  const right = normalise(cross([0, 1, 0], back));
  const up = cross(back, right);
  const tanV = Math.tan((lens.fovDeg * DEG) / 2);
  const tanH = tanV * lens.aspect;
  let distance = 0;
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const v: Vec3 = [x - target[0], y - target[1], z - target[2]];
        // The corner's depth from the camera is distance - dot(v, back); it must cover its offset from the axis.
        const need = dot(v, back) + MARGIN * Math.max(Math.abs(dot(v, up)) / tanV, Math.abs(dot(v, right)) / tanH);
        distance = Math.max(distance, need);
      }
  return { target, position: [target[0] + back[0] * distance, target[1] + back[1] * distance, target[2] + back[2] * distance] };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalise = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
