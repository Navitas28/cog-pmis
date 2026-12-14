import { CameraControls } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { type PerspectiveCamera, Vector3 } from "three";
import { cn } from "@/lib/cn";
import type { Vec3 } from "./geometry/frame";
import { type CameraPose, cameraPreset, frameBounds, type SceneBounds } from "./view-model/camera-presets";
import { CAMERA_PRESETS, type CameraPresetName } from "./view-model/types";

export interface CameraRigProps {
  /** The whole model, for the presets. */
  bounds: SceneBounds;
  view: CameraPresetName;
  /** The selection to fly to and frame; null frames the whole model. */
  focus: SceneBounds | null;
  /** Bump to fly to the current view again (a preset pill clicked twice, after the user orbited away). */
  reframe?: number;
}

/** Seconds a fly-to takes to settle (camera-controls' smooth time). */
const FLY_SMOOTH_S = 0.55;
/** Width kept clear for the labels beside the model, in pixels. */
const LABEL_ROOM_PX = 420;
/** A selection is framed no closer than this share of the whole model's framing distance, so it keeps its context. */
const FOCUS_MIN_SHARE = 0.55;

/**
 * Camera controls (orbit, pan, dolly, touch) with eased flights: to a preset view of the whole model when the view
 * changes, and to the selection's bounds, from the current direction, when the focus changes. The first pose is set
 * without a flight so the first frame is already framed.
 */
export function CameraRig({ bounds, view, focus, reframe = 0 }: CameraRigProps): ReactNode {
  const controls = useRef<CameraControls>(null);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const first = useRef(true);
  // Frame into the canvas less the room the level labels take beside the model.
  const lens = { fovDeg: camera.fov, aspect: Math.max(0.5, size.width - LABEL_ROOM_PX) / Math.max(1, size.height) };
  const radius = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;
  const focusKey = focus ? [...focus.min, ...focus.max].map((n) => n.toFixed(2)).join(",") : "";

  // The far plane follows the model's size, so a model that grows (a new one loaded) is never clipped.
  useEffect(() => fitFarPlane(camera, radius), [camera, radius]);

  // Presets: fly to the view of the whole model.
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c) return;
    const pose = cameraPreset(view, bounds, lens);
    void fly(c, pose, !first.current);
    first.current = false;
    // Only a new view (or a reframe request) moves the camera; bounds and lens changes do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, reframe]);

  // The model grew or shrank (an explode): keep it framed from where the camera looks now, unless a selection is.
  const boundsKey = [...bounds.min, ...bounds.max].map((n) => n.toFixed(2)).join(",");
  const lastBounds = useRef(boundsKey);
  useEffect(() => {
    const c = controls.current;
    if (!c || lastBounds.current === boundsKey) return;
    lastBounds.current = boundsKey;
    if (focus) return;
    void fly(c, frameBounds(directionOf(c), bounds, lens), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey]);

  // Selection: frame it from where the camera looks now; back to the whole model when it clears.
  const skipFocus = useRef(true);
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (skipFocus.current) {
      skipFocus.current = false;
      if (!focus) return;
    }
    const dir = directionOf(c);
    const whole = frameBounds(dir, bounds, lens);
    if (!focus) return void fly(c, whole, true);
    const pose = frameBounds(dir, focus, lens);
    const wholeDistance = distance(whole);
    const d = Math.max(distance(pose), FOCUS_MIN_SHARE * wholeDistance);
    const position: Vec3 = [pose.target[0] + dir[0] * d, pose.target[1] + dir[1] * d, pose.target[2] + dir[2] * d];
    void fly(c, { position, target: pose.target }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  return (
    <CameraControls
      ref={controls}
      makeDefault
      smoothTime={FLY_SMOOTH_S}
      draggingSmoothTime={0.12}
      minDistance={Math.max(2, radius * 0.15)}
      maxDistance={radius * 12}
      // Never under the ground: the lowest view looks a little up at the stack.
      maxPolarAngle={Math.PI / 2 - 0.02}
      dollyToCursor
    />
  );
}

function fitFarPlane(camera: PerspectiveCamera, radius: number) {
  camera.far = Math.max(2000, radius * 40);
  camera.updateProjectionMatrix();
}

/** The unit vector from the camera's target to the camera. */
function directionOf(c: CameraControls): Vec3 {
  const back = c.camera.position.clone().sub(c.getTarget(new Vector3())).normalize();
  return [back.x, back.y, back.z];
}

function fly(c: CameraControls, pose: CameraPose, animate: boolean) {
  return c.setLookAt(...pose.position, ...pose.target, animate);
}

const distance = (p: CameraPose) => Math.hypot(p.position[0] - p.target[0], p.position[1] - p.target[1], p.position[2] - p.target[2]);

/** The soft drop shadow of controls floating over the canvas. */
export const FLOATING_SHADOW = "shadow-[0_1px_2px_rgba(31,36,48,0.06),0_6px_20px_-6px_rgba(31,36,48,0.18)]";

const VIEW_NAMES: Record<CameraPresetName, string> = { "3d": "3D Iso", top: "Top Plan", south: "South", east: "East" };

/** The preset views as a row of pills over the canvas (3D Iso, Top Plan, South, East). */
export function ViewPresets({ view, onChange, className }: { view: CameraPresetName; onChange: (view: CameraPresetName) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Camera view" className={cn("flex rounded-full bg-white/95 p-1 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
      {CAMERA_PRESETS.map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={view === p}
          onClick={() => onChange(p)}
          className={cn(
            "h-8 rounded-full px-3.5 text-[0.8125rem] font-medium transition-colors",
            view === p ? "bg-brand-600 text-white shadow-sm" : "text-muted hover:bg-brand-50 hover:text-brand-700",
          )}
        >
          {VIEW_NAMES[p]}
        </button>
      ))}
    </div>
  );
}
