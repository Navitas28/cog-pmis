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

/** The pose of a named view that frames the bounds fully, looking at their centre. */
export function cameraPreset(_name: CameraPresetName, _bounds: SceneBounds): CameraPose {
  throw new Error("not implemented");
}
