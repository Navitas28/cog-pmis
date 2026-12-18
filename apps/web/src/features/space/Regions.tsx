import type { SpaceMode, SpaceNode, TimelineAi, TimelineFrame } from "@pmis/shared";
import { Edges } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { Color, ExtrudeGeometry, type Group, type Mesh, Shape, Vector2 } from "three";
import { useLabels } from "@/lib/labels";
import { toLocal, type Origin } from "./geometry/frame";
import type { LevelPrism } from "./geometry/massing";
import { floorAppearance } from "./view-model/floor-appearance";
import type { SpaceColorSettings } from "./view-model/types";

const CLICK_SLOP_PX = 5;
const OPACITY = 0.88;
const EDGE = "#3b3763";

export interface RegionsProps {
  /** The nodes whose shape came from a plan region (source "dxf") and have a footprint. */
  regions: SpaceNode[];
  /** The levels, to find the one a region is on and to follow its lift. */
  prisms: LevelPrism[];
  nodes: SpaceNode[];
  origin: Origin;
  /** The levels whose regions are drawn: an isolated level's, since the level is a solid volume otherwise. */
  visibleLevels: ReadonlySet<string>;
  frame: TimelineFrame | null;
  ai: TimelineAi[];
  mode: SpaceMode;
  settings: SpaceColorSettings;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  liftRef: RefObject<Map<string, number>>;
  /** Each region's mesh as it mounts, for the selection and hover outlines. */
  onMesh?: (nodeId: string, mesh: Mesh | null) => void;
}

/**
 * The regions of placed plans that became shapes (plan slice 6): a translucent-looking prism the level's height for each
 * mapped node, coloured like any node by the colour mode, selectable like one. Drawn for isolated levels; they ride with
 * the level's explode lift. A region is a node of its own, so its panel, table row and progress are the node's.
 */
export function Regions({ regions, prisms, nodes, origin, visibleLevels, frame, ai, mode, settings, selectedId, hoveredId, onSelect, onHover, liftRef, onMesh }: RegionsProps): ReactNode {
  const levelOf = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const levels = new Set(prisms.map((p) => p.nodeId));
    const out = new Map<string, string>();
    for (const r of regions) {
      for (let n = byId.get(r.parentId ?? ""); n; n = n.parentId ? byId.get(n.parentId) : undefined) {
        if (levels.has(n.id)) {
          out.set(r.id, n.id);
          break;
        }
      }
    }
    return out;
  }, [regions, prisms, nodes]);
  return (
    <>
      {regions.map((r) => {
        const level = levelOf.get(r.id);
        if (!level || !visibleLevels.has(level)) return null;
        return (
          <Region key={r.id} node={r} levelId={level} origin={origin} frame={frame} ai={ai} mode={mode} settings={settings} selected={selectedId === r.id} hovered={hoveredId === r.id} onSelect={onSelect} onHover={onHover} liftRef={liftRef} onMesh={onMesh} />
        );
      })}
    </>
  );
}

function Region({
  node,
  levelId,
  origin,
  frame,
  ai,
  mode,
  settings,
  selected,
  hovered,
  onSelect,
  onHover,
  liftRef,
  onMesh,
}: { node: SpaceNode; levelId: string; origin: Origin; selected: boolean; hovered: boolean } & Pick<RegionsProps, "frame" | "ai" | "mode" | "settings" | "onSelect" | "onHover" | "liftRef" | "onMesh">) {
  const L = useLabels();
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<Group>(null);
  const geometry = useMemo(() => {
    const ring = (node.shape?.footprint?.coordinates[0] ?? []).slice(0, -1).map((c) => toLocal(origin, c));
    const shape = new Shape(ring.map(([x, y]) => new Vector2(x, y)));
    const g = new ExtrudeGeometry(shape, { depth: Math.max(0.1, (node.shape?.heightM ?? 3) - 0.1), bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, node.shape?.baseElevationM ?? 0, 0);
    g.computeVertexNormals();
    return g;
  }, [node, origin]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const look = floorAppearance(node, mode, frame, settings, ai, L);
  const color = useMemo(() => new Color(look.color), [look.color]);
  const meshRef = useCallback((m: Mesh | null) => onMesh?.(node.id, m), [onMesh, node.id]);
  useEffect(() => invalidate(), [color, selected, hovered, invalidate]);
  useEffect(() => () => void (document.body.style.cursor = ""), []);
  // The level moves in the explode; the region follows it.
  useFrame(() => {
    if (group.current) group.current.position.y = liftRef.current.get(levelId) ?? 0;
  });
  return (
    <group ref={group}>
      <mesh
        ref={meshRef}
        geometry={geometry}
        userData={{ nodeId: node.id }}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          onHover(node.id);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          onHover(null);
          document.body.style.cursor = "";
        }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (e.delta <= CLICK_SLOP_PX) onSelect(selected ? null : node.id);
        }}
      >
        <meshStandardMaterial color={color} transparent opacity={selected || hovered ? 1 : OPACITY} roughness={0.8} metalness={0} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
        <Edges threshold={20} color={selected ? "#5b50e8" : EDGE} lineWidth={selected ? 2.4 : 1} transparent opacity={selected ? 1 : 0.6} depthWrite={false} raycast={() => undefined} />
      </mesh>
    </group>
  );
}
