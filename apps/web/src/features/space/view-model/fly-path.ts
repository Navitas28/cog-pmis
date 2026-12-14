import type { LocalPoint } from "../geometry/frame";
import type { CameraPose } from "./camera-presets";

/** A camera flight along the road: its length in seconds and the pose at any second of it. */
export interface FlyPath {
  durationS: number;
  /** The pose `t` seconds in, clamped to the flight; the camera looks ahead along the alignment. */
  at(t: number): CameraPose;
}

/** A flight along the alignment (local metres, chainage order) at `speed` metres per second, above and behind the road. */
export function flyPath(_alignmentLocal: LocalPoint[], _speed: number): FlyPath {
  throw new Error("not implemented");
}
