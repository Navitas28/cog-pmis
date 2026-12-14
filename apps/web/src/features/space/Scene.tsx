import type { SpaceMode, SpaceModel, TimelineAi, TimelineFrame } from "@pmis/shared";
import { Bvh, ContactShadows, Environment, Grid, Lightformer, Line } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, N8AO, Outline, SMAA } from "@react-three/postprocessing";
import { KernelSize } from "postprocessing";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type DirectionalLight, type Mesh, Path, PCFShadowMap, Shape, ShapeGeometry, Vector2 } from "three";
import type { Labeler } from "@/features/project/progress-colors";
import { useLabels } from "@/lib/labels";
import { Building, subtreeLevels } from "./Building";
import { CameraRig } from "./CameraRig";
import { type LocalPoint, toLocal, type Vec3 } from "./geometry/frame";
import { buildMassing, type LevelPrism } from "./geometry/massing";
import { LabelTracker, Labels, type SpaceLabel, useLabelLayer } from "./Labels";
import type { SceneBounds } from "./view-model/camera-presets";
import { explodeOffsets } from "./view-model/explode";
import { floorAppearance } from "./view-model/floor-appearance";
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
}

/** Scene background and ground: a soft off-white, a touch cooler than the app canvas so the white chrome floats on it. */
const BACKGROUND = "#f5f6fa";
const SITE_LINE = "#8f87ee";
/**
 * Ground planes sit a hair under ground level (0): the contact shadow camera looks up from there and must be below the
 * slab at ground level yet above the top of the level below ground (the slab reveal is 0.03 m, Building.tsx).
 */
const GROUND_Y = -0.05;
const CONTACT_Y = -0.015;

/**
 * The 3D canvas (ADR 0027): on-demand rendering, a studio light rig built from local light formers (no downloaded
 * environment maps), a soft key light with shadows, contact shadows, ambient occlusion and an outline on hover and
 * selection over a neutral ground with a soft grid. Draws the building stack from the model with labels that ride along.
 */
export function Scene({ model, frame, ai, mode, view, reframe, explode, settings, selectedId, onSelect, isolatedId, onIsolate, onReady, children }: SceneProps): ReactNode {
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

  const prisms = useMemo(() => (model.origin ? buildMassing(model.nodes, model.space, model.origin) : []), [model]);
  const nodeById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model.nodes]);
  const site = useMemo<Vec3[] | null>(() => (model.origin && model.site ? model.site.coordinates[0]!.map((p) => toLocal(model.origin!, p as [number, number])).map(([x, y]) => [x, 0.02, -y]) : null), [model]);

  // One pit in the ground per column with levels below ground: its footprint.
  const pits = useMemo(() => [...new Map(prisms.filter((p) => p.baseM < 0).map((p) => [p.columnId, p.ring])).values()], [prisms]);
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
      data-ready={ready ? "true" : "false"}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
    >
      <Canvas
        frameloop="demand"
        shadows={{ type: PCFShadowMap }}
        dpr={[1, 2]}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        camera={{ fov: 35, near: 0.5, far: Math.max(2000, radius * 40), position: [radius * 2, radius * 1.5, radius * 2] }}
        onPointerMissed={(e) => {
          const d = down.current;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
          if (e.type === "dblclick") onIsolate(null);
          else onSelect(null);
        }}
      >
        <color attach="background" args={[BACKGROUND]} />
        <fog attach="fog" args={[BACKGROUND, radius * 8, radius * 22]} />
        <StudioLights bounds={bounds} />
        <Ground radius={radius} pits={pits} />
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
            onSelect={onSelect}
            onHover={setHoveredId}
            onIsolate={(id) => {
              onIsolate(id);
              if (id) onSelect(id);
            }}
            liftRef={liftRef}
            onMesh={onMesh}
          />
        </Bvh>
        <ContactShadows position={[0, CONTACT_Y, 0]} scale={radius * 3} resolution={1024} blur={2.6} far={Math.max(4, radius * 0.6)} opacity={0.5} color="#2b2750" />
        <CameraRig bounds={bounds} view={view} focus={focus} reframe={reframe} />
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
function Ground({ radius, pits }: { radius: number; pits: LocalPoint[][] }) {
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
        cellSize={5}
        cellThickness={0.7}
        cellColor="#e6e7ef"
        sectionSize={25}
        sectionThickness={1}
        sectionColor="#d9d8ea"
        fadeDistance={Math.max(240, radius * 10)}
        fadeStrength={1.5}
        followCamera={false}
      />
    </group>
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
