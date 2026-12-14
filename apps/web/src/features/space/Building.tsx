import type { SpaceMode, SpaceNode, TimelineAi, TimelineFrame } from "@pmis/shared";
import { Edges } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Color, ExtrudeGeometry, type Group, Mesh, type MeshStandardMaterial, Shape, Vector2 } from "three";
import { BEHIND_COLOR } from "@/features/project/progress-colors";
import { useLabels } from "@/lib/labels";
import type { LevelPrism } from "./geometry/massing";
import { explodeOffsets } from "./view-model/explode";
import { floorAppearance } from "./view-model/floor-appearance";
import type { SpaceColorSettings } from "./view-model/types";

export interface BuildingProps {
  nodes: SpaceNode[];
  prisms: LevelPrism[];
  frame: TimelineFrame | null;
  ai: TimelineAi[];
  mode: SpaceMode;
  settings: SpaceColorSettings;
  /** 0-1. */
  explode: number;
  selectedId: string | null;
  hoveredId: string | null;
  /** The node shown alone (double-click), a level or a column; null shows all. */
  isolatedId: string | null;
  onSelect: (nodeId: string | null) => void;
  onHover: (nodeId: string | null) => void;
  onIsolate: (nodeId: string | null) => void;
  /** Filled every frame with each level's current lift in metres, for labels that ride along with the explode. */
  liftRef?: RefObject<Map<string, number>>;
  /** Each level's mesh as it mounts (null as it unmounts), for the selection and hover outlines. Keep it stable. */
  onMesh?: (nodeId: string, mesh: Mesh | null) => void;
}

/** A pointer that moved more than this many pixels between down and up was a drag (orbit), not a click. */
const CLICK_SLOP_PX = 5;
/** A hair between slabs, so faces of stacked levels never fight; the edge lines mark the levels. */
const SLAB_REVEAL_M = 0.03;
/** Seconds the explode, colour and ghost springs take to settle about two thirds of the way. */
const SMOOTH_S = 0.22;
const EDGE_COLOR = "#3b3763";
const GHOST_OPACITY = 0.1;
/** The brand violet a level glows with when hovered (faintly) or selected. */
const GLOW_COLOR = "#6a60ee";
const HOVER_GLOW = 0.16;
const SELECTED_GLOW = 0.24;

/**
 * The building stack: one extruded mesh per level with crisp edges over shaded volumes (the CAD shaded look), coloured
 * by mode, exploding with an eased spring and ghosting everything but the isolated node. Animation runs in useFrame on
 * refs, so React renders only when props change; the canvas renders on demand and stops once every spring settles.
 */
export function Building({ nodes, prisms, frame, ai, mode, settings, explode, selectedId, hoveredId, isolatedId, onSelect, onHover, onIsolate, liftRef, onMesh }: BuildingProps): ReactNode {
  const invalidate = useThree((s) => s.invalidate);
  const L = useLabels();
  const groups = useRef(new Map<string, Group>());
  const factor = useRef({ value: explode, velocity: 0 });
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedSet = useMemo(() => (selectedId ? subtreeLevels(selectedId, prisms, nodeById) : new Set<string>()), [selectedId, prisms, nodeById]);
  const isolatedSet = useMemo(() => (isolatedId ? subtreeLevels(isolatedId, prisms, nodeById) : null), [isolatedId, prisms, nodeById]);

  useEffect(() => invalidate(), [explode, invalidate]);
  // A pointer over a level when the scene goes away would leave the hand cursor behind.
  useEffect(() => () => void (document.body.style.cursor = ""), []);

  // What the groups were last placed for: a settled stack is not placed again every frame.
  const placed = useRef<{ factor: number; prisms: LevelPrism[] } | null>(null);

  useFrame((_, delta) => {
    const moving = smoothDamp(factor.current, explode, SMOOTH_S, delta);
    if (!moving && placed.current?.factor === factor.current.value && placed.current.prisms === prisms) return;
    placed.current = { factor: factor.current.value, prisms };
    const offsets = explodeOffsets(prisms, factor.current.value);
    const lifts = liftRef?.current;
    lifts?.clear();
    for (const p of prisms) {
      const lift = offsets.get(p.nodeId)!;
      const g = groups.current.get(p.nodeId);
      if (g) g.position.y = lift;
      // A column's label sits on its top level, so it rides with that level's lift.
      lifts?.set(p.nodeId, lift);
      lifts?.set(p.columnId, Math.max(lifts.get(p.columnId) ?? 0, lift));
    }
    if (moving) invalidate();
  });

  return (
    <group>
      {prisms.map((p) => {
        const node = nodeById.get(p.nodeId);
        if (!node) return null;
        const look = floorAppearance(node, mode, frame, settings, ai, L);
        return (
          <Level
            key={p.nodeId}
            prism={p}
            color={look.color}
            behind={look.behind}
            ghost={isolatedSet !== null && !isolatedSet.has(p.nodeId)}
            hovered={hoveredId === p.nodeId}
            selected={selectedSet.has(p.nodeId)}
            groupRef={(g) => (g ? groups.current.set(p.nodeId, g) : groups.current.delete(p.nodeId))}
            onMesh={onMesh}
            onSelect={() => onSelect(p.nodeId === selectedId ? null : p.nodeId)}
            onHover={onHover}
            onIsolate={() => onIsolate(isolatedId === p.nodeId ? null : p.nodeId)}
          />
        );
      })}
    </group>
  );
}

interface LevelProps {
  prism: LevelPrism;
  color: string;
  behind: boolean;
  ghost: boolean;
  hovered: boolean;
  selected: boolean;
  groupRef: (g: Group | null) => void;
  onMesh?: (nodeId: string, mesh: Mesh | null) => void;
  onSelect: () => void;
  onHover: (nodeId: string | null) => void;
  onIsolate: () => void;
}

function Level({ prism, color, behind, ghost, hovered, selected, groupRef, onMesh, onSelect, onHover, onIsolate }: LevelProps) {
  const invalidate = useThree((s) => s.invalidate);
  const meshRef = useCallback((m: Mesh | null) => onMesh?.(prism.nodeId, m), [onMesh, prism.nodeId]);
  const geometry = useMemo(() => slabGeometry(prism), [prism]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useRef<MeshStandardMaterial>(null);
  const target = useMemo(() => volumeColor(color), [color]);
  // The material starts at the first colour; later colours blend in from the frame loop.
  const [initial] = useState(() => volumeColor(color));
  const fade = useRef({ value: ghost ? GHOST_OPACITY : 1, velocity: 0 });
  const glow = useRef({ value: 0, velocity: 0 });
  const glowTarget = selected ? SELECTED_GLOW : hovered ? HOVER_GLOW : 0;

  useEffect(() => invalidate(), [color, ghost, glowTarget, invalidate]);

  useFrame((_, delta) => {
    const m = material.current;
    if (!m) return;
    const blend = 1 - Math.exp(-delta / (SMOOTH_S * 0.6));
    m.color.lerp(target, blend);
    const colorMoving = Math.abs(m.color.r - target.r) + Math.abs(m.color.g - target.g) + Math.abs(m.color.b - target.b) > 0.002;
    if (!colorMoving) m.color.copy(target);
    const fadeMoving = smoothDamp(fade.current, ghost ? GHOST_OPACITY : 1, SMOOTH_S, delta);
    m.opacity = fade.current.value;
    const glowMoving = smoothDamp(glow.current, glowTarget, SMOOTH_S * 0.6, delta);
    m.emissiveIntensity = glow.current.value;
    const transparent = fade.current.value < 0.999;
    if (m.transparent !== transparent) {
      m.transparent = transparent;
      m.depthWrite = !transparent;
      m.needsUpdate = true;
    }
    if (colorMoving || fadeMoving || glowMoving) invalidate();
  });

  return (
    <group ref={groupRef}>
      <mesh
        ref={meshRef}
        geometry={geometry}
        castShadow={!ghost}
        receiveShadow
        userData={{ nodeId: prism.nodeId }}
        // Ghosts are not picked; the prototype's raycast is set back explicitly when they return.
        raycast={ghost ? noRaycast : Mesh.prototype.raycast}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          onHover(prism.nodeId);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          onHover(null);
          document.body.style.cursor = "";
        }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (e.delta <= CLICK_SLOP_PX) onSelect();
        }}
        onDoubleClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onIsolate();
        }}
      >
        <meshStandardMaterial ref={material} color={initial} emissive={GLOW_COLOR} emissiveIntensity={0} roughness={0.78} metalness={0} envMapIntensity={0.9} polygonOffset polygonOffsetFactor={2} polygonOffsetUnits={4} />
        <Edges threshold={20} {...edgeStyle({ ghost, selected, hovered, behind })} transparent depthWrite={false} raycast={() => undefined} />
      </mesh>
    </group>
  );
}

/**
 * The edge lines of a level: violet and bold when selected, violet when hovered, amber when behind plan, else a fine dark
 * line; faint when ghosted. Lines write no depth and the coloured ones draw last, so where a level's edge meets its
 * neighbour's the coloured line wins cleanly instead of fighting it.
 */
function edgeStyle({ ghost, selected, hovered, behind }: { ghost: boolean; selected: boolean; hovered: boolean; behind: boolean }) {
  if (ghost) return { color: EDGE_COLOR, lineWidth: 1, opacity: 0.18, renderOrder: 2 };
  if (selected) return { color: SELECTED_EDGE, lineWidth: 2.6, opacity: 1, renderOrder: 4 };
  if (hovered) return { color: HOVER_EDGE, lineWidth: 2, opacity: 1, renderOrder: 4 };
  if (behind) return { color: BEHIND_COLOR, lineWidth: 2.2, opacity: 1, renderOrder: 3 };
  return { color: EDGE_COLOR, lineWidth: 1.2, opacity: 0.7, renderOrder: 2 };
}
const SELECTED_EDGE = "#5b50e8";
const HOVER_EDGE = "#8f87ee";

/**
 * The fill of a volume: the mode's colour lifted a little towards white. Large lit faces read stronger than the small
 * swatches the scale was picked for, so the lift keeps the 3D pastel like the rest of the app; the hue stays.
 */
function volumeColor(hex: string): Color {
  return new Color(hex).lerp(WHITE, VOLUME_LIFT);
}
const WHITE = new Color("#ffffff");
const VOLUME_LIFT = 0.16;

const noRaycast = () => undefined;

/** The level's footprint extruded from its base to just under its top, in scene axes (x east, y up, z south). */
function slabGeometry(p: LevelPrism): ExtrudeGeometry {
  const shape = new Shape(p.ring.map(([x, y]) => new Vector2(x, y)));
  const height = Math.max(0.1, p.topM - p.baseM - SLAB_REVEAL_M);
  const g = new ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  // Shape x, y is east, north; extruded along +z. Turn it so the extrusion points up and north becomes -z.
  g.rotateX(-Math.PI / 2);
  g.translate(0, p.baseM, 0);
  g.computeVertexNormals();
  return g;
}

/** The levels a node stands for: itself when it is a level, else every level under it. */
export function subtreeLevels(nodeId: string, prisms: LevelPrism[], nodeById: Map<string, SpaceNode>): Set<string> {
  const under = (id: string): boolean => {
    for (let n = nodeById.get(id); n; n = n.parentId ? nodeById.get(n.parentId) : undefined) if (n.id === nodeId) return true;
    return false;
  };
  return new Set(prisms.filter((p) => p.nodeId === nodeId || under(p.nodeId)).map((p) => p.nodeId));
}

/**
 * A critically damped spring towards a target (Game Programming Gems 4, 1.10), the ease of every motion here.
 * Returns whether it is still moving; it snaps once close, so the on-demand canvas can stop rendering.
 */
export function smoothDamp(state: { value: number; velocity: number }, target: number, smoothTime: number, delta: number): boolean {
  const dt = Math.min(delta, 0.1);
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = state.value - target;
  const temp = (state.velocity + omega * change) * dt;
  state.velocity = (state.velocity - omega * temp) * exp;
  state.value = target + (change + temp) * exp;
  if (Math.abs(state.value - target) < 1e-4 && Math.abs(state.velocity) < 1e-3) {
    state.value = target;
    state.velocity = 0;
    return false;
  }
  return true;
}
