import type { Settings } from "@pmis/shared";

/** Company settings the 3D space colours by: the AI variance threshold and the points behind plan that count as delayed. */
export type SpaceColorSettings = Pick<Settings, "aiVarianceThresholdPts" | "statusDelayedPts">;

/** The camera views: a three-quarter view, and straight down, from the south and from the east. */
export const CAMERA_PRESETS = ["3d", "top", "south", "east"] as const;
export type CameraPresetName = (typeof CAMERA_PRESETS)[number];
