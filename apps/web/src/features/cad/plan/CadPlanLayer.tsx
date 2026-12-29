import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { Group } from "three";
import type { CadBox, PlanTransform } from "@pmis/shared";
import { CadLayers } from "../render/CadLayers";
import { useCadDrawing } from "../worker/useCadDrawing";

export interface CadPlanLayerProps {
  /** The drawing document of the placed version. */
  drawingUrl: string;
  /** The part of a multi-plan sheet that is this plan, in drawing units. */
  clip: CadBox | null;
  /** Layers the mapping of this plan marked as hidden. */
  hiddenLayers: string[];
  /** From drawing units to the project's frame (shared/cad-placement.ts). */
  transform: PlanTransform;
  /** Height of the plan in the scene when the level is not lifted: a hair above the level's top. */
  y: number;
  /** The level's lift from the explode, read every frame so the plan rides with its level. */
  lift?: () => number;
}

/**
 * A placed plan on a level in the 3D scene (ADR 0039): the drawing's line batches in a group that scales by the unit,
 * turns by the placement's rotation and moves to its place, in scene axes (x east, y up, z south). A plan is flat, so the
 * drawing's x, y lie on the level's top. Lines test depth, so the plan of a level below is hidden by the one above.
 */
export function CadPlanLayer({ drawingUrl, clip, hiddenLayers, transform, y, lift }: CadPlanLayerProps) {
  const state = useCadDrawing(drawingUrl, clip);
  const group = useRef<Group>(null);
  const visible = useMemo(() => (state.status === "ready" ? state.meta.layers.map((l) => l.on && !hiddenLayers.includes(l.name)) : []), [state, hiddenLayers]);
  // The explode moves levels in the frame loop; the plan follows.
  useFrame(() => {
    if (group.current) group.current.position.y = y + (lift?.() ?? 0);
  });
  if (state.status !== "ready") return null;
  return (
    <group ref={group} position={[transform.east, y, -transform.north]} rotation={[0, transform.rotation, 0]}>
      <group rotation={[-Math.PI / 2, 0, 0]} scale={transform.metresPerUnit}>
        <CadLayers batches={state.batches} visible={visible} depth />
      </group>
    </group>
  );
}
