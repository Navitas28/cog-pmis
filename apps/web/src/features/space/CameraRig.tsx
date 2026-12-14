import type { ReactNode } from "react";
import type { CameraPresetName } from "./view-model/types";
import type { SceneBounds } from "./view-model/camera-presets";

export interface CameraRigProps {
  /** The whole model, for the presets. */
  bounds: SceneBounds;
  view: CameraPresetName;
  /** The selection to fly to and frame; null frames the whole model. */
  focus: SceneBounds | null;
  onViewChange?: (view: CameraPresetName) => void;
}

/** Camera controls with eased fly-to, the preset views (3d, top, south, east) and the view cube. */
export function CameraRig(_props: CameraRigProps): ReactNode {
  return null;
}
