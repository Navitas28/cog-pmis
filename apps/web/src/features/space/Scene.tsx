import { WebGLGate } from "@/components/webgl/WebGLGate";
import { type CrossSection, formatChainage, type PlacementView, type SpaceMode, type SpaceModel, type SpaceNode, type TimelineAi, type TimelineFrame } from "@pmis/shared";
import { Bvh, ContactShadows, Environment, Grid, Lightformer, Line } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, N8AO, Outline, SMAA } from "@react-three/postprocessing";
import { KernelSize } from "postprocessing";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BufferGeometry, DoubleSide, type DirectionalLight, Float32BufferAttribute, type Mesh, Path, PCFShadowMap, Shape, ShapeGeometry, Vector2 } from "three";
import type { Labeler } from "@/features/project/progress-colors";
import { cn } from "@/lib/cn";
import { useLabels } from "@/lib/labels";
import { Building, subtreeLevels } from "./Building";
import { PlanLayers } from "./PlanLayers";
import { Regions } from "./Regions";
import { CameraRig } from "./CameraRig";
import { FLOATING_SHADOW } from "./scene-utils";
import { type LocalPoint, toLocal, type Vec3 } from "./geometry/frame";
import { buildMassing, type LevelPrism } from "./geometry/massing";
import { excavation, type Pit } from "./geometry/pit";
import { LabelTracker, Labels, type SpaceLabel, useLabelLayer } from "./Labels";
import { CLICK_SLOP_PX, peelGap, RoadCorridor, type RoadHover, roadWidthM, stackHeight } from "./RoadCorridor";
import { type AlignmentLine, alignmentLine } from "./road/alignment";
import { ChainageMarkers, MarkerSpacing } from "./road/ChainageMarkers";
import { markerChainages } from "./road/markers";
import { roadViewPose, stretchBounds } from "./road/road-view";
import { CutPlane } from "./road/CutPlane";
import { groupingStretches, isStretch } from "./road/nodes";
import { layerTint } from "./road/ribbon-material";
import { statusOf } from "./SectionSlicer";
import { groundProfile, type LocalRect, niceStep, Terrain, useTerrain } from "./Terrain";
import type { Lens, SceneBounds } from "./view-model/camera-presets";
import { explodeOffsets } from "./view-model/explode";
import { floorAppearance } from "./view-model/floor-appearance";
import { flyPath } from "./view-model/fly-path";
import { sectionStack } from "./view-model/section";
import type { CameraPresetName, SpaceColorSettings } from "./view-model/types";

export interface SceneProps {
  model: SpaceModel;
  /** The timeline frame the slider shows (frameAt); null while it loads: the scene draws with no figures (no work colour). */
  frame: TimelineFrame | null;
  /** The latest AI estimates (the timeline's `ai`). */
  ai: TimelineAi[];
  mode: SpaceMode;
  view: CameraPresetName;
  /** Bump to fly to `view` again even when it did not change. */
  reframe?: number;
  /** Explode (buildings) or peel (roads) factor, 0-1. */
  explode: number;
  /** Road layer keys shown, bottom up. */
  layers: string[];
  settings: SpaceColorSettings;
  selectedId: string | null;
  onSelect: (nodeId: string | null) => void;
  /** The node shown alone (double-click), others ghosted; null shows all. */
  isolatedId: string | null;
  onIsolate: (nodeId: string | null) => void;
  /** Called once the first frame with geometry has rendered; the canvas container also gets data-ready="true". */
  onReady?: () => void;
  /** Overlays drawn over the canvas (view presets, legend, panels). */
  children?: ReactNode;
  /** Pixels a panel covers at the right of the canvas, by the canvas width: the camera frames into the rest. */
  rightInset?: (canvasWidthPx: number) => number;
  /** Pixels kept clear right of the model for the level labels (CameraRig); 0 for a preview without them. */
  labelRoom?: number;
  /** Pixels covered by controls at the top and the bottom of the canvas (CameraRig); none by default. */
  insetY?: readonly [number, number];
  /** Plans placed on levels, and whether to show them on every level (else only on the isolated one). Buildings only. */
  plans?: PlacementView[];
  showPlans?: boolean;

  // ---------- Roads only (model.space.kind "corridor") ----------
  /** Vertical exaggeration of the layer thicknesses (1 = true scale); default ROAD_EXAGGERATION. */
  exaggeration?: number;
  /** Seat the road on terrain from the elevation tiles (default); off, or if the tiles fail, a flat ground. */
  terrain?: boolean;
  /** Satellite imagery draped on the terrain instead of the neutral ground. */
  satellite?: boolean;
  /** Hatch stretches planned done by the frame date but not done (default on). */
  showPlanned?: boolean;
  /** The section cut's chainage: the cut plane in the scene (the page shows the cut card); null or absent for none. */
  section?: number | null;
  /** The cut moved (dragged in the scene, the ruler or the arrows), or closed (null). */
  onSectionChange?: (chainage: number | null) => void;
  /** Fly the camera along the road; it stops at the end and calls onFlyingChange(false). */
  flying?: boolean;
  onFlyingChange?: (flying: boolean) => void;
  /** Fly-along speed in metres per second; default FLY_SPEED_MPS. */
  flySpeed?: number;
}

/** The default vertical exaggeration of a road's layers: thin courses (40 mm) still read at a glance. */
export const ROAD_EXAGGERATION = 20;
/** The default fly-along speed: a 5 km road in about a minute. */
export const FLY_SPEED_MPS = 90;

/** The 3D canvas: a building stack or a road corridor, by the pack's space config. */
export function Scene(props: SceneProps): ReactNode {
  return props.model.space.kind === "corridor" ? <RoadScene {...props} /> : <BuildingScene {...props} />;
}

/** Scene background and ground: a soft off-white, a touch cooler than the app canvas so the white chrome floats on it. */
const BACKGROUND = "#f5f6fa";
const SITE_LINE = "#8f87ee";
/**
 * Ground planes sit a hair under ground level (0): the contact shadow camera looks up from there and must be below the
 * slab at ground level yet above the top of the level below ground (the slab reveal is 0.03 m, Building.tsx).
 */
const GROUND_Y = -0.05;
/** How long a click on a level waits for a second click before it selects. */
const DOUBLE_CLICK_MS = 260;
const CONTACT_Y = -0.015;

/**
 * The 3D canvas (ADR 0027): on-demand rendering, a studio light rig built from local light formers (no downloaded
 * environment maps), a soft key light with shadows, contact shadows, ambient occlusion and an outline on hover and
 * selection over a neutral ground with a soft grid. Draws the building stack from the model with labels that ride along.
 */
function BuildingScene({ model, frame, ai, mode, view, reframe, explode, settings, selectedId, onSelect, isolatedId, onIsolate, onReady, children, rightInset, labelRoom, insetY, plans, showPlans }: SceneProps): ReactNode {
  const L = useLabels();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const liftRef = useRef(new Map<string, number>());
  const [meshes, setMeshes] = useState<ReadonlyMap<string, Mesh>>(new Map());
  const onMesh = useCallback((id: string, mesh: Mesh | null) => {
    setMeshes((prev) => {
      if ((prev.get(id) ?? null) === mesh) return prev;
      const next = new Map(prev);
      if (mesh) next.set(id, mesh);
      else next.delete(id);
      return next;
    });
  }, []);
  const labelLayer = useLabelLayer();
  const down = useRef<{ x: number; y: number } | null>(null);
  // A click on a level selects it once a double-click can no longer follow: selecting at once would fly the camera
  // between the two clicks, and the double-click (show alone) would land on another level or on nothing.
  const clickTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(clickTimer.current), []);
  const selectSoon = useCallback(
    (id: string | null) => {
      clearTimeout(clickTimer.current);
      clickTimer.current = setTimeout(() => onSelect(id), DOUBLE_CLICK_MS);
    },
    [onSelect],
  );

  const prisms = useMemo(() => (model.origin ? buildMassing(model.nodes, model.space, model.origin) : []), [model]);
  // Regions of placed plans (nodes shaped from a DXF region): drawn on isolated levels, and on the level of a selected region.
  const regionNodes = useMemo(() => model.nodes.filter((n) => n.shape?.source === "dxf" && n.shape.footprint), [model.nodes]);
  const regionLevels = useMemo(() => {
    const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
    const out = new Set<string>(isolatedId ? subtreeLevels(isolatedId, prisms, nodeById) : []);
    const levels = new Set(prisms.map((p) => p.nodeId));
    for (const id of [selectedId, isolatedId]) {
      if (!id || !regionNodes.some((r) => r.id === id)) continue;
      for (let n = nodeById.get(nodeById.get(id)?.parentId ?? ""); n; n = n.parentId ? nodeById.get(n.parentId) : undefined) {
        if (levels.has(n.id)) {
          out.add(n.id);
          break;
        }
      }
    }
    return out;
  }, [isolatedId, selectedId, prisms, model.nodes, regionNodes]);
  // Plans show on the isolated node's levels, else on every level with the toggle, else on the top level of each column.
  const planLevels = useMemo(() => {
    // Something shown on its own keeps only its own plans: the others would be drawn over it.
    if (isolatedId) return subtreeLevels(isolatedId, prisms, new Map(model.nodes.map((n) => [n.id, n])));
    if (showPlans) return new Set(prisms.map((p) => p.nodeId));
    // Prisms come bottom up within a column, so the last of each column is its top.
    return new Set(new Map(prisms.map((p) => [p.columnId, p.nodeId])).values());
  }, [showPlans, isolatedId, prisms, model.nodes]);
  // Walls stand up only when one level is on its own: on a stack they would be buried in the level above.
  const wallLevel = useMemo(() => {
    if (!isolatedId) return null;
    const ids = [...subtreeLevels(isolatedId, prisms, new Map(model.nodes.map((n) => [n.id, n])))];
    return ids.length === 1 ? ids[0]! : null;
  }, [isolatedId, prisms, model.nodes]);
  const nodeById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model.nodes]);
  const site = useMemo<Vec3[] | null>(() => (model.origin && model.site ? model.site.coordinates[0]!.map((p) => toLocal(model.origin!, p as [number, number])).map(([x, y]) => [x, 0.02, -y]) : null), [model]);

  // One pit dug round each column with levels below ground, so they read as below grade.
  const pits = useMemo(() => excavation(prisms), [prisms]);
  const pitRims = useMemo(() => pits.map((p) => p.rim), [pits]);
  // The model's bounds with the stack at its target explode, so a preset frames the exploded tower too.
  const bounds = useMemo(() => boundsOf(prisms, explodeOffsets(prisms, explode)), [prisms, explode]);
  const radius = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;
  const focus = useMemo(() => {
    if (!selectedId) return null;
    const ids = subtreeLevels(selectedId, prisms, nodeById);
    return ids.size ? boundsOf(prisms.filter((p) => ids.has(p.nodeId)), explodeOffsets(prisms, explode)) : null;
  }, [selectedId, prisms, nodeById, explode]);

  const shown = useMemo(() => (isolatedId ? subtreeLevels(isolatedId, prisms, nodeById) : null), [isolatedId, prisms, nodeById]);
  const labels = useMemo(
    () => labelsOf(prisms, nodeById, { frame, ai, mode, settings, selectedId, hoveredId, shown, label: L }),
    [prisms, nodeById, frame, ai, mode, settings, selectedId, hoveredId, shown, L],
  );
  const outlined = useMemo(() => (selectedId ? subtreeLevels(selectedId, prisms, nodeById) : new Set<string>()), [selectedId, prisms, nodeById]);

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: BACKGROUND }}
      data-testid="space-canvas"
      data-label-root
      data-ready={ready ? "true" : "false"}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
    >
      <WebGLGate fallback={<NoWebGL />}>
      <Canvas
        frameloop="demand"
        shadows={{ type: PCFShadowMap }}
        dpr={[1, 2]}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        camera={{ fov: 35, near: 0.5, far: Math.max(2000, radius * 40), position: [radius * 2, radius * 1.5, radius * 2] }}
        onPointerMissed={(e) => {
          const d = down.current;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
          clearTimeout(clickTimer.current);
          if (e.type === "dblclick") onIsolate(null);
          else onSelect(null);
        }}
      >
        <color attach="background" args={[BACKGROUND]} />
        <fog attach="fog" args={[BACKGROUND, radius * 8, radius * 22]} />
        <StudioLights bounds={bounds} />
        <Ground radius={radius} pits={pitRims} />
        <Pits pits={pits} />
        {site && <Line points={site} color={SITE_LINE} lineWidth={1.25} dashed dashSize={2.4} gapSize={1.6} transparent opacity={0.7} />}
        <Bvh firstHitOnly>
          <Building
            nodes={model.nodes}
            prisms={prisms}
            frame={frame}
            ai={ai}
            mode={mode}
            settings={settings}
            explode={explode}
            selectedId={selectedId}
            hoveredId={hoveredId}
            isolatedId={isolatedId}
            onSelect={selectSoon}
            onHover={setHoveredId}
            onIsolate={(id) => {
              clearTimeout(clickTimer.current);
              onIsolate(id);
              if (id) onSelect(id);
            }}
            liftRef={liftRef}
            onMesh={onMesh}
          />
        </Bvh>
        {model.origin && regionNodes.length > 0 && (
          <Regions
            regions={regionNodes}
            prisms={prisms}
            nodes={model.nodes}
            origin={model.origin}
            visibleLevels={regionLevels}
            frame={frame}
            ai={ai}
            mode={mode}
            settings={settings}
            selectedId={selectedId}
            hoveredId={hoveredId}
            onSelect={onSelect}
            onHover={setHoveredId}
            liftRef={liftRef}
            onMesh={onMesh}
          />
        )}
        {plans && plans.length > 0 && <PlanLayers projectId={model.projectId} placements={plans} prisms={prisms} visible={planLevels} walls={wallLevel} liftRef={liftRef} />}
        <ContactShadows position={[0, CONTACT_Y, 0]} scale={radius * 3} resolution={1024} blur={2.6} far={Math.max(4, radius * 0.6)} opacity={0.5} color="#2b2750" />
        <CameraRig bounds={bounds} view={view} focus={focus} reframe={reframe} insetRight={rightInset} labelRoom={labelRoom} insetY={insetY} />
        <LabelTracker items={labels} layer={labelLayer} liftRef={liftRef} fade={[radius * 5, radius * 9]} />
        <Effects meshes={meshes} outlined={outlined} hoveredId={hoveredId} />
        <ReadySignal
          enabled={prisms.length > 0 || model.origin === null}
          onReady={() => {
            setReady(true);
            onReady?.();
          }}
        />
      </Canvas>
      </WebGLGate>
      <Labels items={labels} layer={labelLayer} onSelect={onSelect} />
      {children}
    </div>
  );
}

/**
 * Studio light: an environment of soft light panels rendered locally once (no HDR download), a warm key light from the
 * south-east that casts soft shadows, and a cool fill from the opposite side.
 */
function StudioLights({ bounds }: { bounds: SceneBounds }) {
  const key = useRef<DirectionalLight>(null);
  const size = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const cz = (bounds.min[2] + bounds.max[2]) / 2;
  const half = size * 2.2;
  useEffect(() => {
    const light = key.current;
    if (!light) return;
    light.target.position.set(cx, 0, cz);
    light.target.updateMatrixWorld();
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.needsUpdate = true;
  }, [cx, cz, half]);
  return (
    <>
      <Environment resolution={256} frames={1} environmentIntensity={1}>
        <Lightformer form="rect" intensity={0.5} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[12, 12, 1]} />
        <Lightformer form="rect" intensity={2.3} position={[8, 2, 6]} rotation-y={Math.PI / 4} scale={[10, 5, 1]} />
        <Lightformer form="rect" intensity={1.5} position={[-8, 2, 6]} rotation-y={-Math.PI / 3} scale={[8, 4, 1]} color="#e9e7ff" />
        <Lightformer form="ring" intensity={0.66} position={[0, 1, -9]} scale={4} color="#ffffff" />
      </Environment>
      <hemisphereLight args={["#ffffff", "#f4f4fa", 1.25]} />
      <directionalLight
        ref={key}
        castShadow
        position={[cx - size * 0.8, size * 1.6, cz + size * 1.0]}
        intensity={1}
        color="#fffaf2"
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-radius={6}
        shadow-camera-left={-half}
        shadow-camera-right={half}
        shadow-camera-top={half}
        shadow-camera-bottom={-half}
        shadow-camera-near={0.5}
        shadow-camera-far={size * 5}
      />
      <directionalLight position={[cx + size, size * 0.6, cz + size * 0.4]} intensity={0.4} color="#e8ecff" />
    </>
  );
}

/**
 * The ground: an opaque off-white plane in the background colour (so it meets the sky with no horizon line and the
 * ambient occlusion and contact shadow ground the building), a shadow catcher for the key light, and a soft 5 m grid
 * with 25 m sections that fades with distance. Footprints with levels below ground are cut out of it, so an exploded
 * or isolated basement shows in its pit.
 */
function Ground({ radius, pits, cellSize = 5, sectionSize = 25, fadeDistance = Math.max(240, radius * 10) }: { radius: number; pits: LocalPoint[][]; cellSize?: number; sectionSize?: number; fadeDistance?: number }) {
  const extent = Math.max(600, radius * 40);
  const geometry = useMemo(() => {
    const shape = new Shape();
    shape.absarc(0, 0, extent, 0, Math.PI * 2, false);
    for (const ring of pits) shape.holes.push(new Path(ring.map(([x, y]) => new Vector2(x, y))));
    const g = new ShapeGeometry(shape, 96);
    g.rotateX(-Math.PI / 2);
    return g;
  }, [extent, pits]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <group position={[0, GROUND_Y, 0]}>
      <mesh geometry={geometry}>
        <meshBasicMaterial color={BACKGROUND} />
      </mesh>
      <mesh geometry={geometry} position={[0, 0.002, 0]} receiveShadow>
        <shadowMaterial transparent opacity={0.12} color="#2b2750" depthWrite={false} />
      </mesh>
      <Grid
        position={[0, 0.006, 0]}
        args={[10, 10]}
        infiniteGrid
        cellSize={cellSize}
        cellThickness={0.7}
        cellColor="#e6e7ef"
        sectionSize={sectionSize}
        sectionThickness={1}
        sectionColor="#d9d8ea"
        fadeDistance={fadeDistance}
        fadeStrength={1.5}
        followCamera={false}
        // After the pit caps (Pits), which keep the grid out of the pits.
        renderOrder={PIT_CAP_ORDER + 1}
      />
    </group>
  );
}

/** Pits draw their cap after the levels' edge lines (render order up to 4) and before the grid. */
const PIT_CAP_ORDER = 5;
const PIT_WALL = "#cdc8df";
const PIT_FLOOR = "#dcd9e8";
const PIT_RIM = "#8f87c4";

/**
 * The pits round levels below ground: earth-toned walls from the ground down to a floor under the lowest level, a fine
 * rim line on the ground, and an invisible cap at ground level drawn after everything in the pit, so the ground grid
 * (drawn after it) does not float over the opening.
 */
function Pits({ pits }: { pits: Pit[] }) {
  const parts = useMemo(
    () =>
      pits.map((p) => {
        const top = GROUND_Y;
        const positions: number[] = [];
        for (let i = 0; i < p.rim.length; i++) {
          const [ax, ay] = p.rim[i]!;
          const [bx, by] = p.rim[(i + 1) % p.rim.length]!;
          positions.push(ax, top, -ay, bx, top, -by, bx, p.floorM, -by, ax, top, -ay, bx, p.floorM, -by, ax, p.floorM, -ay);
        }
        const walls = new BufferGeometry();
        walls.setAttribute("position", new Float32BufferAttribute(positions, 3));
        walls.computeVertexNormals();
        const plane = new ShapeGeometry(new Shape(p.rim.map(([x, y]) => new Vector2(x, y))));
        plane.rotateX(-Math.PI / 2);
        const rim = [...p.rim, p.rim[0]!].map(([x, y]): Vec3 => [x, 0.01, -y]);
        // Ground level marked on the building too: where the levels below ground begin.
        const grade = [...p.footprint, p.footprint[0]!].map(([x, y]): Vec3 => [x, 0.02, -y]);
        return { id: p.columnId, walls, plane, floorM: p.floorM, rim, grade };
      }),
    [pits],
  );
  useEffect(
    () => () => {
      for (const p of parts) {
        p.walls.dispose();
        p.plane.dispose();
      }
    },
    [parts],
  );
  return (
    <>
      {parts.map((p) => (
        <group key={p.id}>
          <mesh geometry={p.walls} receiveShadow>
            <meshStandardMaterial color={PIT_WALL} roughness={1} side={DoubleSide} />
          </mesh>
          <mesh geometry={p.plane} position={[0, p.floorM, 0]} receiveShadow>
            <meshStandardMaterial color={PIT_FLOOR} roughness={1} />
          </mesh>
          <mesh geometry={p.plane} position={[0, GROUND_Y + 0.004, 0]} renderOrder={PIT_CAP_ORDER}>
            <meshBasicMaterial transparent colorWrite={false} depthWrite />
          </mesh>
          <Line points={p.rim} color={PIT_RIM} lineWidth={1.25} />
          <Line points={p.grade} color={PIT_RIM} lineWidth={1.5} dashed dashSize={0.8} gapSize={0.5} renderOrder={PIT_CAP_ORDER} />
        </group>
      ))}
    </>
  );
}

/** Ambient occlusion, the selection outline (violet) and the hover outline (light violet), then anti-aliasing. */
function Effects({ meshes, outlined, hoveredId }: { meshes: ReadonlyMap<string, Mesh>; outlined: Set<string>; hoveredId: string | null }) {
  const invalidate = useThree((s) => s.invalidate);
  const [selection, hover] = useMemo(
    () => [[...outlined].flatMap((id) => meshes.get(id) ?? []), hoveredId && !outlined.has(hoveredId) ? [meshes.get(hoveredId)].filter((m): m is Mesh => !!m) : []],
    [outlined, hoveredId, meshes],
  );
  useEffect(() => invalidate(), [selection, hover, invalidate]);
  return (
    <EffectComposer multisampling={0} enableNormalPass={false} autoClear={false}>
      <N8AO aoRadius={1.5} distanceFalloff={1} intensity={1.2} quality="high" color="#000000" halfRes={false} />
      <Outline selection={hover} selectionLayer={11} visibleEdgeColor={0x6a60ee} hiddenEdgeColor={0x6a60ee} edgeStrength={8} blur kernelSize={KernelSize.SMALL} xRay={false} />
      <Outline selection={selection} selectionLayer={10} visibleEdgeColor={0x5b50e8} hiddenEdgeColor={0x5b50e8} edgeStrength={10} blur kernelSize={KernelSize.SMALL} xRay={false} />
      <SMAA />
    </EffectComposer>
  );
}

/** Calls onReady once, after the first frame with geometry has been drawn and shown. */
function ReadySignal({ enabled, onReady }: { enabled: boolean; onReady: () => void }) {
  const done = useRef(false);
  const callback = useRef(onReady);
  useEffect(() => {
    callback.current = onReady;
  });
  const pending = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pending.current), []);
  useFrame(() => {
    if (!enabled || done.current) return;
    done.current = true;
    // The frame is drawn after this callback; announce it once the browser has shown it.
    pending.current = requestAnimationFrame(() => (pending.current = requestAnimationFrame(() => callback.current())));
  });
  return null;
}

function boundsOf(prisms: LevelPrism[], lift: Map<string, number>): SceneBounds {
  if (!prisms.length) return { min: [-20, 0, -20], max: [20, 10, 20] };
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of prisms) {
    const up = lift.get(p.nodeId) ?? 0;
    for (const [x, y] of p.ring) {
      min[0] = Math.min(min[0], x);
      max[0] = Math.max(max[0], x);
      min[2] = Math.min(min[2], -y);
      max[2] = Math.max(max[2], -y);
    }
    min[1] = Math.min(min[1], p.baseM + up);
    max[1] = Math.max(max[1], p.topM + up);
  }
  return { min, max };
}

/** The last segment of a node's code ("B1-T1-F05" gives "F05"), a short badge that holds no vertical word. */
const badgeOf = (code: string) => code.split(/[-./\s]+/).filter(Boolean).at(-1) ?? code;

/** One label per level (pointing at its corners at mid height, on the right on screen) and one per column, on top. */
function labelsOf(
  prisms: LevelPrism[],
  nodeById: Map<string, SpaceModel["nodes"][number]>,
  s: { frame: TimelineFrame | null; ai: TimelineAi[]; mode: SpaceMode; settings: SpaceColorSettings; selectedId: string | null; hoveredId: string | null; shown: Set<string> | null; label: Labeler },
): SpaceLabel[] {
  const out: SpaceLabel[] = [];
  const columns = new Map<string, LevelPrism[]>();
  for (const p of prisms) columns.set(p.columnId, [...(columns.get(p.columnId) ?? []), p]);
  for (const p of prisms) {
    const node = nodeById.get(p.nodeId);
    if (!node) continue;
    const look = floorAppearance(node, s.mode, s.frame, s.settings, s.ai, s.label);
    const mid = (p.baseM + p.topM) / 2;
    const anchors = p.ring.map(([x, y]): Vec3 => [x, mid, -y]);
    out.push({
      id: p.nodeId,
      nodeId: p.nodeId,
      text: node.name,
      detail: look.label,
      badge: badgeOf(node.code),
      swatch: look.color,
      behind: look.behind,
      aiFlag: look.aiFlag,
      position: centroid(anchors),
      anchors,
      placement: "side",
      // Upper levels first when space is short, then the flagged ones win over plain ones.
      priority: p.topM / 100 + (look.behind || look.aiFlag ? 50 : 0),
      selected: p.nodeId === s.selectedId,
      hovered: p.nodeId === s.hoveredId,
      hint: look.hint,
      dimmed: s.shown !== null && !s.shown.has(p.nodeId),
    });
  }
  for (const [columnId, levels] of columns) {
    const node = nodeById.get(columnId);
    if (!node) continue;
    const top = Math.max(...levels.map((l) => l.topM));
    const ring = levels[0]!.ring.map(([x, y]): Vec3 => [x, top, -y]);
    const look = floorAppearance(node, s.mode, s.frame, s.settings, s.ai, s.label);
    out.push({
      id: columnId,
      nodeId: columnId,
      text: node.name,
      detail: look.label,
      swatch: look.color,
      behind: look.behind,
      aiFlag: look.aiFlag,
      position: centroid(ring),
      placement: "above",
      priority: 200,
      selected: columnId === s.selectedId,
      hint: look.hint,
    });
  }
  return out;
}

function centroid(points: Vec3[]): Vec3 {
  const n = points.length;
  return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n, points.reduce((s, p) => s + p[2], 0) / n];
}

// ---------- Roads ----------

/** Room around the road the terrain covers: a share of the road's extent, at least this many metres. */
const TERRAIN_PAD_M = 150;
const TERRAIN_PAD_SHARE = 0.06;
/** Closest the camera may come to what it looks at on a road, so a single lane can fill the view. */
const ROAD_MIN_DISTANCE_M = 6;
/** The road's labels sit above it, not beside it: no room kept for them at the side. */
const ROAD_LABEL_ROOM_PX = 0;
/** Metres of road either side of the cut framed when it opens. */
const CUT_FRAME_M = 45;

/**
 * The road corridor scene (plan 3d-space-phase-a, "Roads: the layered corridor"): the layer ribbons seated on terrain
 * (or a flat ground), chainage markers every km, pills for the grouping stretches at their mid chainage, a hover
 * tooltip with chainage, layer and status, the section cut and the fly-along.
 */
function RoadScene(props: SceneProps): ReactNode {
  const { model, frame, ai, mode, view, reframe, explode, layers, settings, selectedId, onSelect, onReady, children, rightInset, insetY } = props;
  const { exaggeration = ROAD_EXAGGERATION, terrain = true, satellite = false, showPlanned = true, section = null, onSectionChange, flying = false, onFlyingChange, flySpeed = FLY_SPEED_MPS } = props;
  const L = useLabels();
  const [ready, setReady] = useState(false);
  /** What the pointer is over, with its position in the canvas for the tooltip. */
  const [hover, setHover] = useState<(RoadHover & { x: number; y: number }) | null>(null);
  const onRoadHover = useCallback((h: RoadHover | null) => {
    const box = container.current?.getBoundingClientRect();
    setHover(h && box ? { ...h, x: h.clientX - box.left, y: h.clientY - box.top } : null);
  }, []);
  const labelLayer = useLabelLayer();
  const liftRef = useRef(new Map<string, number>());
  const down = useRef<{ x: number; y: number } | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const flyReadout = useRef<HTMLSpanElement>(null);
  const flyBar = useRef<HTMLDivElement>(null);

  const { origin, alignment, crossSection } = model;
  const alignmentLocal = useMemo<LocalPoint[]>(() => (origin && alignment ? alignment.geometry.coordinates.map((p) => toLocal(origin, p as [number, number])) : []), [origin, alignment]);
  const hasLine = alignmentLocal.length >= 2;
  const start = alignment?.startChainage ?? 0;
  const end = alignment?.endChainage ?? 0;
  const line = useMemo(() => alignmentLine(alignmentLocal, start, end), [alignmentLocal, start, end]);
  const halfWidth = crossSection ? roadWidthM(crossSection) / 2 : 0;
  const rect = useMemo<LocalRect | null>(() => {
    if (alignmentLocal.length < 2) return null;
    const [w, s, e, n] = extentOf(alignmentLocal);
    const pad = Math.max(TERRAIN_PAD_M, TERRAIN_PAD_SHARE * Math.max(e - w, n - s));
    return [w - pad, s - pad, e + pad, n + pad];
  }, [alignmentLocal]);
  const terrainState = useTerrain(origin, rect, terrain && !!crossSection, satellite);
  const profile = useMemo(() => (terrainState.field && origin && crossSection ? groundProfile(terrainState.field, origin, line, halfWidth) : null), [terrainState.field, origin, crossSection, line, halfWidth]);
  const groundAt = useMemo(() => (profile ? (c: number) => profile.at(c) : null), [profile]);
  const ground = useCallback((c: number) => groundAt?.(c) ?? 0, [groundAt]);
  const stackH = crossSection ? stackHeight(crossSection, exaggeration) : 0;
  const topAt = useCallback((c: number) => ground(c) + stackH, [ground, stackH]);
  const visibleLayers = useMemo(() => {
    const all = crossSection?.layers.map((l) => l.layer) ?? [];
    // No layer chosen means all of them: a road never shows as nothing.
    return layers.length ? all.filter((l) => layers.includes(l)) : all;
  }, [crossSection, layers]);
  const peelMax = crossSection ? peelGap(crossSection, exaggeration) * Math.max(0, crossSection.layers.length - 1) : 0;

  // The whole road with the stack at full peel, so peeling never reframes the camera.
  const bounds = useMemo<SceneBounds>(() => {
    if (!rect || !crossSection) return { min: [-20, 0, -20], max: [20, 10, 20] };
    const [w, s, e, n] = extentOf(alignmentLocal);
    const samples = Array.from({ length: 64 }, (_, i) => ground(start + ((end - start) * i) / 63));
    return {
      min: [w - halfWidth, Math.min(...samples), -n - halfWidth],
      max: [e + halfWidth, Math.max(...samples) + stackH + peelMax, -s + halfWidth],
    };
  }, [rect, crossSection, alignmentLocal, ground, start, end, halfWidth, stackH, peelMax]);
  const radius = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;

  const nodeById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model.nodes]);
  const focus = useMemo<SceneBounds | null>(() => {
    const n = selectedId ? nodeById.get(selectedId) : undefined;
    if (!n || !isStretch(n)) return null;
    return stretchBounds(line, n.fromChainage, n.toChainage, { halfWidthM: halfWidth, heightM: stackH + peelMax, groundAt: ground });
  }, [selectedId, nodeById, line, halfWidth, ground, stackH, peelMax]);

  // Opening the cut flies to it, close enough to read the stack, even with a stretch selected; sliding it then leaves
  // the camera be, and closing it goes back to the selection.
  const [cutOpenedAt, setCutOpenedAt] = useState<number | null>(section);
  if ((section === null) !== (cutOpenedAt === null)) setCutOpenedAt(section);
  const cutFocus = useMemo<SceneBounds | null>(
    () => (cutOpenedAt === null ? null : stretchBounds(line, cutOpenedAt - CUT_FRAME_M, cutOpenedAt + CUT_FRAME_M, { halfWidthM: halfWidth, heightM: stackH + peelMax, groundAt: ground })),
    [cutOpenedAt, line, halfWidth, ground, stackH, peelMax],
  );

  // Markers thin out as the road shrinks on screen (MarkerSpacing reports the step).
  const [markerStepM, setMarkerStepM] = useState(1000);
  const markers = useMemo(() => (alignment ? markerChainages(start, end, markerStepM) : []), [alignment, start, end, markerStepM]);
  // The opening 3D view looks along the road's first third; the other presets frame the whole road.
  const viewPose = useCallback(
    (v: CameraPresetName, lens: Lens) => (v === "3d" && hasLine ? roadViewPose(line, { halfWidthM: halfWidth, heightM: stackH, groundAt: ground }, lens) : null),
    [hasLine, line, halfWidth, stackH, ground],
  );
  const markerHeight = Math.max(12, stackH * 1.6);
  const labels = useMemo(
    () => roadLabels({ nodes: model.nodes, line, topAt, markers, markerHeight, frame, ai, mode, settings, selectedId, hoveredId: hover?.nodeId ?? null, label: L }),
    [model.nodes, line, topAt, markers, markerHeight, frame, ai, mode, settings, selectedId, hover?.nodeId, L],
  );
  const liftIds = useMemo(() => labels.filter((l) => !l.id.startsWith(MARKER_ID)).map((l) => l.id), [labels]);

  const path = useMemo(() => {
    if (alignmentLocal.length < 2) return null;
    return flyPath(line.points, flySpeed, { groundAt: (d) => topAt(line.chainageAlong(d)) });
  }, [alignmentLocal, line, flySpeed, topAt]);
  const flyAlong = useMemo(
    () =>
      path
        ? {
            path,
            playing: flying,
            onTick: (d: number) => {
              const length = line.lengthM || 1;
              if (flyReadout.current) flyReadout.current.textContent = formatChainage(line.chainageAlong(d));
              if (flyBar.current) flyBar.current.style.width = `${(d / length) * 100}%`;
            },
            onEnd: () => onFlyingChange?.(false),
          }
        : null,
    [path, flying, line, onFlyingChange],
  );

  const tooltip = hover && crossSection ? hoverText(hover, frame, crossSection, nodeById, L) : null;
  const hasRoad = !!(origin && alignment && crossSection && alignmentLocal.length >= 2);
  const gridCell = niceStep(radius / 12);

  return (
    <div
      ref={container}
      className="relative h-full w-full overflow-hidden"
      style={{ background: BACKGROUND }}
      data-testid="space-canvas"
      data-label-root
      data-ready={ready ? "true" : "false"}
      data-terrain={terrainState.status}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onPointerLeave={() => setHover(null)}
    >
      <WebGLGate fallback={<NoWebGL />}>
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        camera={{ fov: 35, near: 0.5, far: Math.max(2000, radius * 40), position: [radius * 2, radius * 1.5, radius * 2] }}
        onPointerMissed={(e) => {
          const d = down.current;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP_PX) return;
          if (e.type === "click") onSelect(null);
        }}
      >
        <color attach="background" args={[BACKGROUND]} />
        <fog attach="fog" args={[BACKGROUND, radius * 8, radius * 22]} />
        <StudioLights bounds={bounds} />
        {terrainState.field && origin && rect && profile ? (
          <Terrain origin={origin} rect={rect} field={terrainState.field} baseM={profile.baseM} imagery={terrainState.imagery} />
        ) : (
          <Ground radius={radius} pits={[]} cellSize={gridCell} sectionSize={gridCell * 5} fadeDistance={radius * 2.2} />
        )}
        {hasRoad && crossSection && (
          <>
            <Bvh firstHitOnly>
              <RoadCorridor
                alignmentLocal={alignmentLocal}
                startChainage={start}
                endChainage={end}
                crossSection={crossSection}
                nodes={model.nodes}
                frame={frame}
                visibleLayers={visibleLayers}
                peel={explode}
                exaggeration={exaggeration}
                groundAt={groundAt}
                showPlanned={showPlanned}
                cut={section}
                selectedId={selectedId}
                hoveredId={hover?.nodeId ?? null}
                onSelect={onSelect}
                onHover={onRoadHover}
                liftRef={liftRef}
                liftIds={liftIds}
              />
            </Bvh>
            <ChainageMarkers line={line} chainages={markers} topAt={topAt} heightM={markerHeight} />
            {section !== null && onSectionChange && (
              <CutPlane line={line} chainage={section} groundAt={ground} halfWidthM={halfWidth + 6} heightM={stackH + peelMax * Math.min(1, explode) + 8} onChange={onSectionChange} />
            )}
          </>
        )}
        <CameraRig
          bounds={bounds}
          view={view}
          focus={cutFocus ?? focus}
          reframe={reframe}
          fly={flyAlong}
          minDistance={ROAD_MIN_DISTANCE_M}
          focusMinShare={0}
          viewPose={viewPose}
          insetRight={rightInset}
          labelRoom={ROAD_LABEL_ROOM_PX}
          insetY={insetY}
        />
        <MarkerSpacing line={line} topAt={topAt} onStep={setMarkerStepM} />
        <LabelTracker items={labels} layer={labelLayer} liftRef={liftRef} fade={[radius * 5, radius * 9]} />
        <Effects meshes={NO_MESHES} outlined={NO_IDS} hoveredId={null} />
        <ReadySignal
          enabled={!hasRoad || terrainState.status !== "loading"}
          onReady={() => {
            setReady(true);
            onReady?.();
          }}
        />
      </Canvas>
      </WebGLGate>
      {/* Labels stack among themselves; the tooltip and fly readout float above all of them. */}
      <div className="absolute inset-0 isolate pointer-events-none">
        <Labels items={labels} layer={labelLayer} onSelect={(id) => nodeById.has(id) && onSelect(id)} />
      </div>
      {tooltip && hover && (
        <div
          role="tooltip"
          data-testid="road-hover"
          className="pointer-events-none absolute left-0 top-0 z-20 rounded-xl bg-ink/90 px-3 py-2 text-xs text-white shadow-lg backdrop-blur-sm"
          style={{ transform: `translate3d(${Math.round(hover.x + 14)}px, ${Math.round(hover.y + 14)}px, 0)` }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <span className="size-2.5 rounded-[3px] ring-1 ring-white/30" style={{ background: tooltip.swatch }} />
            {tooltip.title}
            <span className="tabular font-medium text-white/75">{tooltip.chainage}</span>
          </div>
          <div className="mt-0.5 text-white/75">{tooltip.detail}</div>
        </div>
      )}
      {flying && (
        <div className={cn("pointer-events-auto absolute bottom-[calc(var(--chrome-bottom,5rem)+0.5rem)] left-[calc((100%-var(--chrome-right,0px))/2)] z-10 flex -translate-x-1/2 items-center gap-3 rounded-full bg-white/95 py-1.5 pl-4 pr-1.5 text-xs ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW)} data-testid="fly-hud" data-label-obstacle>
          <span className="font-medium text-muted">{L("chainage")}</span>
          <span ref={flyReadout} data-testid="fly-chainage" className="tabular w-12 text-[0.8125rem] font-semibold text-ink">
            {formatChainage(start)}
          </span>
          <div className="h-1.5 w-40 overflow-hidden rounded-full bg-brand-50">
            <div ref={flyBar} className="h-full w-0 rounded-full bg-brand-600" />
          </div>
          <button type="button" onClick={() => onFlyingChange?.(false)} className="h-7 rounded-full bg-brand-600 px-3 font-medium text-white hover:bg-brand-700">
            Stop
          </button>
        </div>
      )}
      {children}
    </div>
  );
}

const NO_MESHES: ReadonlyMap<string, Mesh> = new Map();
const NO_IDS = new Set<string>();
const MARKER_ID = "chainage:";

/** West, south, east and north of a line in local metres (a loop: a 40 km line may hold too many points to spread). */
function extentOf(points: LocalPoint[]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    w = Math.min(w, x);
    e = Math.max(e, x);
    s = Math.min(s, y);
    n = Math.max(n, y);
  }
  return [w, s, e, n];
}

/**
 * The road's labels: a pill over each grouping stretch (a package, its stretches) at its mid chainage, the selected or
 * hovered stretch's own, and a chainage pill atop each marker post.
 */
function roadLabels(s: {
  nodes: SpaceNode[];
  line: AlignmentLine;
  topAt: (c: number) => number;
  markers: number[];
  markerHeight: number;
  frame: TimelineFrame | null;
  ai: TimelineAi[];
  mode: SpaceMode;
  settings: SpaceColorSettings;
  selectedId: string | null;
  hoveredId: string | null;
  label: Labeler;
}): SpaceLabel[] {
  const out: SpaceLabel[] = [];
  const grouping = new Set(groupingStretches(s.nodes).map((n) => n.id));
  for (const node of s.nodes) {
    if (!isStretch(node)) continue;
    const pinned = node.id === s.selectedId || node.id === s.hoveredId;
    if (!grouping.has(node.id) && !pinned) continue;
    const mid = (node.fromChainage + node.toChainage) / 2;
    const [x, y] = s.line.pointAt(mid);
    const look = floorAppearance(node, s.mode, s.frame, s.settings, s.ai, s.label);
    out.push({
      id: node.id,
      nodeId: node.id,
      text: node.name,
      detail: look.label,
      swatch: look.color,
      behind: look.behind,
      aiFlag: look.aiFlag,
      position: [x, s.topAt(mid) + 1.5, -y],
      placement: "above",
      // Wider stretches first: the package over its stretches when space is short.
      priority: 100 + (node.toChainage - node.fromChainage) / 1000 - node.depth,
      selected: node.id === s.selectedId,
      hovered: node.id === s.hoveredId,
      hint: look.hint,
    });
  }
  for (const c of s.markers) {
    const [x, y] = s.line.pointAt(c);
    out.push({ id: `${MARKER_ID}${c}`, text: formatChainage(c), position: [x, s.topAt(c) + s.markerHeight, -y], placement: "above", priority: 10 });
  }
  return out;
}

/** The hover tooltip: layer and lane, the chainage, the layer's status there and the stretch a click selects. */
function hoverText(hover: RoadHover, frame: TimelineFrame | null, crossSection: CrossSection, nodeById: Map<string, SpaceNode>, L: Labeler) {
  const stack = sectionStack(frame, crossSection, hover.chainage);
  const index = stack.findIndex((l) => l.layer === hover.layer);
  const lane = stack[index]?.lanes.find((x) => x.lane === hover.lane);
  const status = L(statusOf(lane ?? { done: false, planned: false }));
  const node = hover.nodeId ? nodeById.get(hover.nodeId) : undefined;
  return {
    title: `${L(hover.layer)} ${L(hover.lane)}`,
    chainage: formatChainage(hover.chainage),
    swatch: `#${layerTint(index, crossSection.layers.length).getHexString()}`,
    detail: node ? `${status} · ${node.name}` : status,
  };
}

/** Where the canvas would be when the browser cannot draw WebGL: the table and the panels still work (ADR 0038). */
function NoWebGL() {
  return (
    <div role="status" data-testid="space-no-webgl" className="grid h-full w-full place-items-center px-6 text-center text-sm text-muted">
      This browser cannot draw the 3D view. Use the table to see the same locations.
    </div>
  );
}
