import { CameraControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { type PerspectiveCamera, Vector3 } from "three";
import { cn } from "@/lib/cn";
import { FLOATING_SHADOW } from "./scene-utils";
import type { Vec3 } from "./geometry/frame";
import { type CameraPose, cameraPreset, frameBounds, type Lens, type SceneBounds } from "./view-model/camera-presets";
import type { FlyPath } from "./view-model/fly-path";
import { CAMERA_PRESETS, type CameraPresetName } from "./view-model/types";

export interface CameraRigProps {
  /** The whole model, for the presets. */
  bounds: SceneBounds;
  view: CameraPresetName;
  /** The selection to fly to and frame; null frames the whole model. */
  focus: SceneBounds | null;
  /** Bump to fly to the current view again (a preset pill clicked twice, after the user orbited away). */
  reframe?: number;
  /** A flight along the road (fly-along): glides the camera down it while playing; null for none. */
  fly?: FlyAlong | null;
  /** Closest the camera may come to its target, in metres; default a share of the model's size. */
  minDistance?: number;
  /**
   * A focus is framed no closer than this share of the whole model's framing distance, so it keeps its context
   * (default FOCUS_MIN_SHARE); a road, long and thin, frames a short stretch close up with 0.
   */
  focusMinShare?: number;
  /** A pose of its own for a view (a road's opening view along it); null or absent uses the preset over the bounds. */
  viewPose?: (view: CameraPresetName, lens: Lens) => CameraPose | null;
  /**
   * Pixels at the right of the canvas covered by a panel: the view's centre moves to the middle of the rest, so a
   * selection is framed where it can be seen, not under the panel. Eased when it changes.
   */
  insetRight?: (canvasWidthPx: number) => number;
  /**
   * Pixels kept clear at the right of the framed model for its side labels (default LABEL_ROOM_PX); the model moves
   * left by half of it. 0 for a scene without side labels, such as a small preview.
   */
  labelRoom?: number;
  /** Pixels at the top and the bottom of the canvas covered by controls: the view frames between them. */
  insetY?: readonly [number, number];
}

/** The fly-along: the path, whether it plays, and where it has got to. */
export interface FlyAlong {
  path: FlyPath;
  playing: boolean;
  /** Called every frame of the flight with the metres flown, for a readout outside the canvas (no React render). */
  onTick?: (distanceM: number) => void;
  /** Called once the flight reaches the end of the road. */
  onEnd?: () => void;
}

/** Seconds the camera takes to swing from where it is to the start of a flight before gliding. */
const FLY_LEAD_S = 0.9;

/** Seconds a fly-to takes to settle (camera-controls' smooth time). */
const FLY_SMOOTH_S = 0.55;
/** Width kept clear for the labels beside the model, in pixels. */
export const LABEL_ROOM_PX = 280;
const NO_INSET_Y = [0, 0] as const;
/** The label room takes at most this share of the width left beside a panel. */
const LABEL_ROOM_SHARE = 0.3;
/** How fast the view's centre follows a panel opening or closing (per second, exponential). */
const INSET_EASE = 9;
/** A selection is framed no closer than this share of the whole model's framing distance, so it keeps its context. */
const FOCUS_MIN_SHARE = 0.55;

/**
 * Camera controls (orbit, pan, dolly, touch) with eased flights: to a preset view of the whole model when the view
 * changes, and to the selection's bounds, from the current direction, when the focus changes. The first pose is set
 * without a flight so the first frame is already framed.
 */
export function CameraRig({
  bounds,
  view,
  focus,
  reframe = 0,
  fly = null,
  minDistance,
  focusMinShare = FOCUS_MIN_SHARE,
  viewPose,
  insetRight,
  labelRoom = LABEL_ROOM_PX,
  insetY = NO_INSET_Y,
}: CameraRigProps): ReactNode {
  const controls = useRef<CameraControls>(null);
  const invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const first = useRef(true);
  // Frame into the canvas less the panel over it, the room the level labels take beside the model, and the controls
  // floating at its top and bottom.
  const panel = Math.max(0, Math.min(insetRight?.(size.width) ?? 0, size.width * 0.6));
  // The label room shrinks on a narrow canvas (a tablet beside the panel), so the model never gets squeezed to nothing.
  const room = panel + Math.max(0, Math.min(labelRoom, (size.width - panel) * LABEL_ROOM_SHARE));
  const top = Math.min(insetY[0], size.height * 0.4);
  const bottom = Math.min(insetY[1], size.height * 0.4);
  const freeH = Math.max(1, size.height - top - bottom);
  const lens = {
    fovDeg: (2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * (freeH / Math.max(1, size.height))) * 180) / Math.PI,
    aspect: Math.max(0.5, size.width - room) / freeH,
  };
  // The view's centre sits in the middle of the free area: the projection is shifted so, easing as a panel, a table or
  // a card comes and goes.
  const shift = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  useFrame((_, delta) => {
    const tx = room / 2;
    const ty = (bottom - top) / 2;
    const last = shift.current;
    const k = 1 - Math.exp(-INSET_EASE * Math.min(delta, 0.1));
    const ease = (now: number | undefined, to: number) => (now === undefined || Math.abs(to - now) < 0.5 ? to : now + (to - now) * k);
    const x = ease(last?.x, tx);
    const y = ease(last?.y, ty);
    if (last && x === last.x && y === last.y && last.w === size.width && last.h === size.height) return;
    shift.current = { x, y, w: size.width, h: size.height };
    if (x === 0 && y === 0) camera.clearViewOffset();
    else camera.setViewOffset(size.width, size.height, x, y, size.width, size.height);
    if (x !== tx || y !== ty) invalidate();
  }, -1);
  const radius = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;
  const focusKey = focus ? [...focus.min, ...focus.max].map((n) => n.toFixed(2)).join(",") : "";

  // The far plane follows the model's size, so a model that grows (a new one loaded) is never clipped.
  useEffect(() => fitFarPlane(camera, radius), [camera, radius]);

  // Presets: fly to the view of the whole model.
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c) return;
    const pose = viewPose?.(view, lens) ?? cameraPreset(view, bounds, lens);
    void goTo(c, pose, !first.current);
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
    void goTo(c, viewPose?.(view, lens) ?? frameBounds(directionOf(c), bounds, lens), true);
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
    if (!focus) return void goTo(c, whole, true);
    const pose = frameBounds(dir, focus, lens);
    const wholeDistance = distance(whole);
    const d = Math.max(distance(pose), focusMinShare * wholeDistance);
    const position: Vec3 = [pose.target[0] + dir[0] * d, pose.target[1] + dir[1] * d, pose.target[2] + dir[2] * d];
    void goTo(c, { position, target: pose.target }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // Fly-along: a play starts where the last one stopped (from the start once it ended or the path changed), swinging
  // the camera to the path first; then each frame sets the pose with no smoothing, so the glide is exactly the path's.
  const flight = useRef<{ path: FlyPath; t: number; lead: number; ended: boolean } | null>(null);
  const flyPath = fly?.path ?? null;
  const playing = !!fly?.playing;
  useEffect(() => {
    const c = controls.current;
    if (!c || !flyPath) return;
    if (!playing) {
      c.enabled = true;
      return;
    }
    const f = flight.current;
    // A new path mid-flight (the terrain arrived) carries on from where the camera is; an ended flight starts over.
    if (!f || f.ended || f.t >= flyPath.durationS) flight.current = { path: flyPath, t: 0, lead: FLY_LEAD_S, ended: false };
    else Object.assign(f, { path: flyPath, t: Math.min(f.t, flyPath.durationS), lead: FLY_LEAD_S * 0.4 });
    c.enabled = false;
    void goTo(c, flyPath.at(flight.current!.t), true);
    invalidate();
    return () => void (c.enabled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyPath, playing]);
  const latestFly = useRef(fly);
  useEffect(() => {
    latestFly.current = fly;
  });
  useFrame((_, delta) => {
    const c = controls.current;
    const f = flight.current;
    if (!c || !f || !playing || f.path !== flyPath || f.ended) return;
    invalidate();
    if (f.lead > 0) {
      f.lead -= delta;
      return;
    }
    f.t = Math.min(f.path.durationS, f.t + Math.min(delta, 0.1));
    void goTo(c, f.path.at(f.t), false);
    latestFly.current?.onTick?.(f.path.distanceAt(f.t));
    if (f.t >= f.path.durationS && !f.ended) {
      f.ended = true;
      latestFly.current?.onEnd?.();
    }
  });

  return (
    <CameraControls
      ref={controls}
      makeDefault
      smoothTime={FLY_SMOOTH_S}
      draggingSmoothTime={0.12}
      minDistance={minDistance ?? Math.max(2, radius * 0.15)}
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

/**
 * The unit vector from the camera's target to the camera, where the camera is headed: during a flight that is its
 * end, so a selection made while the camera still eases to a view is framed from that view, the same every time.
 */
function directionOf(c: CameraControls): Vec3 {
  const back = c.getPosition(new Vector3(), true).sub(c.getTarget(new Vector3(), true)).normalize();
  return [back.x, back.y, back.z];
}

function goTo(c: CameraControls, pose: CameraPose, animate: boolean) {
  return c.setLookAt(...pose.position, ...pose.target, animate);
}

const distance = (p: CameraPose) => Math.hypot(p.position[0] - p.target[0], p.position[1] - p.target[1], p.position[2] - p.target[2]);

// Moved to scene-utils.ts; kept here until SpacePage imports it from there.
export { FLOATING_SHADOW } from "./scene-utils";

const VIEW_NAMES: Record<CameraPresetName, string> = { "3d": "3D Iso", top: "Top Plan", south: "South", east: "East" };

/** The preset views as a row of pills over the canvas (3D Iso, Top Plan, South, East). */
export function ViewPresets({ view, onChange, className }: { view: CameraPresetName; onChange: (view: CameraPresetName) => void; className?: string }) {
  return (
    <div data-label-obstacle role="radiogroup" aria-label="Camera view" className={cn("flex rounded-full bg-white/95 p-1 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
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
