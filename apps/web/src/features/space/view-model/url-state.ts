import { SPACE_MODES, type SpaceMode } from "@pmis/shared";
import { CAMERA_PRESETS, type CameraPresetName } from "./types";

/**
 * The 3D space's state in the URL, so a view can be shared and the back button works: the selected node, the colour
 * mode, the slider date, the camera view, the explode or peel factor (0-1) and the road layers shown.
 * Every field is optional; a missing one is the default (no selection, progress, today, 3d, 0, all layers).
 * `thread` is the comment drawer over any project screen (RecordThreadDrawer); it is kept so a comment stays open.
 */
export type SpaceSearch = {
  node?: string;
  mode?: SpaceMode;
  /** YYYY-MM-DD. */
  at?: string;
  view?: CameraPresetName;
  explode?: number;
  /** Road layer keys shown; missing (or empty, as the scene reads it) shows all. */
  layers?: string[];
  thread?: string;
  /** Show the plans placed on levels on every level, not only on an isolated one (plan slice 5). */
  plans?: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** 0-1, two decimals; null when not a number. */
function unit(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

/** The route's validateSearch: reads the search params, dropping any that are not valid. */
export function parseSpaceSearch(search: Record<string, unknown>): SpaceSearch {
  const out: SpaceSearch = {};
  if (typeof search.node === "string" && UUID.test(search.node)) out.node = search.node;
  if (SPACE_MODES.includes(search.mode as SpaceMode)) out.mode = search.mode as SpaceMode;
  if (isDate(search.at)) out.at = search.at;
  if (CAMERA_PRESETS.includes(search.view as CameraPresetName)) out.view = search.view as CameraPresetName;
  const explode = unit(search.explode);
  if (explode) out.explode = explode;
  const layers = Array.isArray(search.layers) ? search.layers.filter((l): l is string => typeof l === "string" && l !== "") : [];
  if (layers.length) out.layers = layers;
  if (typeof search.thread === "string" && search.thread) out.thread = search.thread;
  if (search.plans === true || search.plans === "true" || search.plans === 1 || search.plans === "1") out.plans = true;
  return out;
}

/** The search to navigate to for a state: defaults left out so URLs stay short. The router writes it to the URL. */
export function serialiseSpaceSearch(state: SpaceSearch): SpaceSearch {
  const out: SpaceSearch = {};
  if (state.node) out.node = state.node;
  if (state.mode && state.mode !== "progress") out.mode = state.mode;
  if (state.at) out.at = state.at;
  if (state.view && state.view !== "3d") out.view = state.view;
  const explode = unit(state.explode);
  if (explode) out.explode = explode;
  if (state.layers?.length) out.layers = state.layers;
  if (state.thread) out.thread = state.thread;
  if (state.plans) out.plans = true;
  return out;
}
