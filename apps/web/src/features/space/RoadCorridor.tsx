import type { CrossSection, SpaceLane, SpaceNode, TimelineFrame } from "@pmis/shared";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, type Group, Mesh, MeshStandardMaterial, type PerspectiveCamera } from "three";
import { smoothDamp } from "./scene-utils";
import { sweepCorridor, sweepMedian, type Ribbon } from "./geometry/corridor";
import { coverageTexture } from "./geometry/coverage-texture";
import type { LocalPoint } from "./geometry/frame";
import { isStretch, nodeAtChainage, onLane } from "./road/nodes";
import { COVERAGE_TEXELS, coverageDataTexture, layerTint, MEDIAN_COLOR, ribbonMaterial, setRibbonMarks, setRibbonOpacity, setWidthBoostLens, widenWithDistance, widthBoost, writeCoverage } from "./road/ribbon-material";
import { peelOffsets } from "./view-model/peel";

/** What is under the pointer on the road. */
export interface RoadHover {
  chainage: number;
  layer: string;
  lane: SpaceLane;
  /** The node a click there selects. */
  nodeId: string | null;
  /** Pointer position in the page, for the tooltip. */
  clientX: number;
  clientY: number;
}

export interface RoadCorridorProps {
  /** The alignment in local metres, chainage order. */
  alignmentLocal: LocalPoint[];
  startChainage: number;
  endChainage: number;
  crossSection: CrossSection;
  nodes: SpaceNode[];
  frame: TimelineFrame | null;
  /** Layer keys shown, bottom up; the others fade out. */
  visibleLayers: string[];
  /** 0-1: the layers lift apart, each a gap above the one below. */
  peel: number;
  /** Vertical exaggeration of layer thickness, 1 = true scale. */
  exaggeration: number;
  /** Scene height of the formation at a chainage (the terrain under the road); flat at 0 when not given. */
  groundAt?: ((chainage: number) => number) | null;
  /** Hatch stretches planned done by the frame date but not done. */
  showPlanned: boolean;
  /** The section cut's chainage, drawn as a line across every layer; null without a cut. */
  cut: number | null;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (nodeId: string | null) => void;
  onHover: (hover: RoadHover | null) => void;
  /** Filled every frame with the current lift of the top of the stack, in metres, under each of these ids (labels). */
  liftRef?: RefObject<Map<string, number>>;
  liftIds?: string[];
}

/** A pointer that moved more than this many pixels between down and up was a drag (orbit), not a click. */
export const CLICK_SLOP_PX = 5;
/** Seconds the peel and fade springs take to settle about two thirds of the way. */
const SMOOTH_S = 0.28;
/** The gap between peeled layers, as a share of the exaggerated stack's height. */
const PEEL_GAP_SHARE = 0.32;
const NO_RANGE: [number, number] = [-1, -1];
const noRaycast = () => undefined;

/** The road's full width: both carriageways and shoulders and the median. */
export function roadWidthM(crossSection: CrossSection): number {
  return 2 * (crossSection.carriagewayWidthM + crossSection.shoulderWidthM) + crossSection.medianWidthM;
}

/** The scene height of the exaggerated stack. */
export function stackHeight(crossSection: CrossSection, exaggeration: number): number {
  return crossSection.layers.reduce((s, l) => s + l.thicknessM, 0) * exaggeration;
}

/** The peel gap in scene metres for a stack. */
export function peelGap(crossSection: CrossSection, exaggeration: number): number {
  return stackHeight(crossSection, exaggeration) * PEEL_GAP_SHARE;
}

/**
 * The road corridor (ADR 0027): one solid ribbon per layer and lane swept along the alignment, seated on the ground,
 * each coloured in its shader from a 1D coverage texture by chainage. A new frame rewrites the textures in place (no
 * geometry is rebuilt), so the time slider is instant on a 40 km road. Layers peel apart and fade in and out on eased
 * springs; the median is a neutral strip. Hover reports the chainage, layer and lane under the pointer; a click selects
 * the deepest stretch node there.
 */
export function RoadCorridor(props: RoadCorridorProps): ReactNode {
  const { alignmentLocal, startChainage, endChainage, crossSection, nodes, frame, visibleLayers, peel, exaggeration, groundAt, showPlanned, cut, selectedId, hoveredId, onSelect, onHover, liftRef, liftIds } = props;
  const invalidate = useThree((s) => s.invalidate);
  const roadWidth = roadWidthM(crossSection);
  const boost = useMemo(() => widthBoost(roadWidth), [roadWidth]);
  // The road keeps a readable width on screen from afar: the boost follows the canvas and lens before each render.
  useFrame(({ size, camera }) => setWidthBoostLens(boost, size.height, (camera as PerspectiveCamera).fov ?? 35));
  const layers = crossSection.layers.map((l) => l.layer);
  const layerKey = layers.join(",");

  const ribbons = useMemo(() => {
    const swept = sweepCorridor(alignmentLocal, startChainage, endChainage, crossSection, { exaggeration });
    return swept.map((r) => {
      const geometry = toGeometry(r, groundAt);
      const texture = coverageDataTexture();
      const { material, uniforms } = ribbonMaterial(texture, layerTint(crossSection.layers.findIndex((l) => l.layer === r.layer), crossSection.layers.length), r.carriagewayV, boost);
      uniforms.uSpan.value.set(startChainage, endChainage - startChainage);
      return { layer: r.layer, lane: r.lane, geometry, texture, material, uniforms };
    });
  }, [alignmentLocal, startChainage, endChainage, crossSection, exaggeration, groundAt, boost]);
  useEffect(
    () => () => {
      for (const r of ribbons) {
        r.geometry.dispose();
        r.texture.dispose();
        r.material.dispose();
      }
    },
    [ribbons],
  );

  const median = useMemo(() => {
    const m = sweepMedian(alignmentLocal, startChainage, endChainage, crossSection, { exaggeration });
    return m ? toGeometry(m, groundAt) : null;
  }, [alignmentLocal, startChainage, endChainage, crossSection, exaggeration, groundAt]);
  useEffect(() => () => median?.dispose(), [median]);
  const medianMaterial = useMemo(() => {
    const m = new MeshStandardMaterial({ color: MEDIAN_COLOR, roughness: 0.9, metalness: 0, envMapIntensity: 0.8 });
    m.customProgramCacheKey = () => "pmis-road-median";
    m.onBeforeCompile = (shader) => widenWithDistance(shader, boost);
    return m;
  }, [boost]);
  useEffect(() => () => medianMaterial.dispose(), [medianMaterial]);

  // A new frame: rewrite the coverage textures in place.
  useEffect(() => {
    for (const r of ribbons) {
      const lane = frame?.lanes.find((l) => l.layer === r.layer && l.lane === r.lane);
      writeCoverage(r.texture, coverageTexture(lane?.covered ?? [], startChainage, endChainage, COVERAGE_TEXELS), coverageTexture(lane?.planned ?? [], startChainage, endChainage, COVERAGE_TEXELS));
    }
    invalidate();
  }, [frame, ribbons, startChainage, endChainage, invalidate]);

  // Selection, hover, cut and the planned hatch: uniforms only.
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  useEffect(() => {
    const rangeOn = (id: string | null, lane: SpaceLane): [number, number] => {
      const n = id ? nodeById.get(id) : undefined;
      return n && isStretch(n) && onLane(n, lane) ? [n.fromChainage, n.toChainage] : NO_RANGE;
    };
    for (const r of ribbons) {
      setRibbonMarks(r.uniforms, { select: rangeOn(selectedId, r.lane), hover: rangeOn(hoveredId, r.lane), cut, planned: showPlanned });
    }
    invalidate();
  }, [ribbons, nodeById, selectedId, hoveredId, cut, showPlanned, invalidate]);

  // Peel and visibility springs, per layer group.
  const groups = useRef(new Map<string, Group>());
  const peelState = useRef({ value: peel, velocity: 0 });
  const fades = useRef(new Map<string, { value: number; velocity: number }>());
  const visibleKey = visibleLayers.join(",");
  const gap = peelGap(crossSection, exaggeration);
  const settled = useRef<string | null>(null);
  useEffect(() => {
    settled.current = null;
    invalidate();
  }, [peel, visibleKey, layerKey, gap, ribbons, invalidate]);

  useFrame((_, delta) => {
    const target = `${peel}|${visibleKey}|${gap}|${layerKey}`;
    if (settled.current === target) return;
    let moving = smoothDamp(peelState.current, peel, SMOOTH_S, delta);
    const shown = new Set(visibleLayers);
    const visibleInOrder = layers.filter((l) => shown.has(l));
    const lifts = peelOffsets(visibleInOrder, peelState.current.value, gap);
    let top = 0;
    for (const layer of layers) {
      const fade = fades.current.get(layer) ?? { value: shown.has(layer) ? 1 : 0, velocity: 0 };
      fades.current.set(layer, fade);
      if (smoothDamp(fade, shown.has(layer) ? 1 : 0, SMOOTH_S * 0.8, delta)) moving = true;
      const g = groups.current.get(layer);
      if (!g) continue;
      const lift = lifts.get(layer);
      if (lift !== undefined) g.position.y = lift;
      g.visible = fade.value > 0.01;
      if (shown.has(layer)) top = Math.max(top, g.position.y);
      for (const r of ribbons) {
        if (r.layer !== layer) continue;
        setRibbonOpacity(r, fade.value);
      }
    }
    if (liftRef?.current) for (const id of liftIds ?? []) liftRef.current.set(id, top);
    if (moving) invalidate();
    else settled.current = target;
  });

  const handlers = (layer: string, lane: SpaceLane) => ({
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      const chainage = e.uv?.x;
      if (chainage === undefined) return;
      document.body.style.cursor = "pointer";
      onHover({ chainage, layer, lane, nodeId: nodeAtChainage(nodes, chainage, lane)?.id ?? null, clientX: e.nativeEvent.clientX, clientY: e.nativeEvent.clientY });
    },
    onPointerOut: () => {
      document.body.style.cursor = "";
      onHover(null);
    },
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      const chainage = e.uv?.x;
      if (chainage === undefined || e.delta > CLICK_SLOP_PX) return;
      const id = nodeAtChainage(nodes, chainage, lane)?.id ?? null;
      // The camera flies to the selection: the tooltip would hang over where the road was.
      onHover(null);
      onSelect(id === selectedId ? null : id);
    },
  });
  // A pointer over the road when the scene goes away would leave the hand cursor behind.
  useEffect(() => () => void (document.body.style.cursor = ""), []);

  return (
    <group>
      {layers.map((layer) => (
        <group
          key={layer}
          ref={(g) => {
            if (g) groups.current.set(layer, g);
            else groups.current.delete(layer);
          }}
        >
          {ribbons
            .filter((r) => r.layer === layer)
            .map((r) => (
              <RibbonMesh key={`${r.layer}-${r.lane}`} ribbon={r} pickable={visibleLayers.includes(r.layer)} {...handlers(r.layer, r.lane)} />
            ))}
        </group>
      ))}
      {median && (
        <mesh geometry={median} material={medianMaterial} receiveShadow raycast={() => undefined} />
      )}
    </group>
  );
}

interface RibbonMeshProps {
  ribbon: { geometry: BufferGeometry; material: MeshStandardMaterial };
  /** A hidden (or hiding) layer is not hovered or clicked: the pointer reaches the layer under it. */
  pickable: boolean;
  onPointerMove: (e: ThreeEvent<PointerEvent>) => void;
  onPointerOut: () => void;
  onClick: (e: ThreeEvent<MouseEvent>) => void;
}

function RibbonMesh({ ribbon, pickable, onPointerMove, onPointerOut, onClick }: RibbonMeshProps) {
  return <mesh geometry={ribbon.geometry} material={ribbon.material} receiveShadow raycast={pickable ? Mesh.prototype.raycast : noRaycast} onPointerMove={onPointerMove} onPointerOut={onPointerOut} onClick={onClick} />;
}

/** A swept solid as a BufferGeometry, lifted onto the ground by each vertex's chainage (its `u`). */
function toGeometry(r: Ribbon, groundAt: ((chainage: number) => number) | null | undefined): BufferGeometry {
  const positions = r.positions.slice();
  if (groundAt) for (let i = 0; i < positions.length / 3; i++) positions[i * 3 + 1] = positions[i * 3 + 1]! + groundAt(r.uvs[i * 2]!);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setAttribute("uv", new BufferAttribute(r.uvs, 2));
  g.setAttribute("centre", new BufferAttribute(r.centres, 2));
  g.setIndex(new BufferAttribute(r.indices, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
