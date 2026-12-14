import type { SpaceMode } from "@pmis/shared";
import type { CameraPresetName } from "./types";

/**
 * The 3D space's state in the URL, so a view can be shared and the back button works: the selected node, the colour
 * mode, the slider date, the camera view, the explode or peel factor (0-1) and the road layers shown.
 * Every field is optional; a missing one is the default (no selection, progress, today, 3d, 0, all layers).
 */
export interface SpaceSearch {
  node?: string;
  mode?: SpaceMode;
  /** YYYY-MM-DD. */
  at?: string;
  view?: CameraPresetName;
  explode?: number;
  layers?: string[];
}

/**
 * The route's validateSearch: reads the search params, dropping any that are not valid.
 * Stub until filled: keeps nothing, so the route works with the defaults.
 */
export function parseSpaceSearch(_search: Record<string, unknown>): SpaceSearch {
  return {};
}

/** The search to navigate to for a state: defaults left out so URLs stay short. The router writes it to the URL. */
export function serialiseSpaceSearch(_state: SpaceSearch): SpaceSearch {
  throw new Error("not implemented");
}
