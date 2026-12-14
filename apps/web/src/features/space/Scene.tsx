import type { SpaceMode, SpaceModel, SpaceTimeline } from "@pmis/shared";
import type { ReactNode } from "react";
import type { CameraPresetName, SpaceColorSettings } from "./view-model/types";

export interface SceneProps {
  model: SpaceModel;
  /** Null while it loads: the scene draws with no figures (no work colour). */
  timeline: SpaceTimeline | null;
  mode: SpaceMode;
  /** The slider date, YYYY-MM-DD. */
  at: string;
  view: CameraPresetName;
  /** Explode (buildings) or peel (roads) factor, 0-1. */
  explode: number;
  /** Road layer keys shown, bottom up. */
  layers: string[];
  settings: SpaceColorSettings;
  selectedId: string | null;
  onSelect: (nodeId: string | null) => void;
  /** Called once the first frame with geometry has rendered (the canvas gets data-ready for tests). */
  onReady?: () => void;
  children?: ReactNode;
}

/**
 * The 3D canvas (ADR 0027): on-demand rendering, studio environment, soft key light, contact shadows, ambient occlusion
 * and an outline on hover and selection. Draws the building stack or the road corridor from the model.
 */
export function Scene(_props: SceneProps): ReactNode {
  return null;
}
