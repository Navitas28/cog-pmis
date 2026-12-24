import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, DoubleSide, type Group } from "three";
import { useCadDrawing } from "../worker/useCadDrawing";
import type { CadPlanLayerProps } from "./CadPlanLayer";
import { wallPositions } from "./wall-geometry";

/** The walls of a placed plan standing on a level, placed like the flat plan (CadPlanLayer) and riding with its level. */
export function CadWallLayer({ drawingUrl, clip, hiddenLayers, transform, y, lift }: CadPlanLayerProps) {
  const state = useCadDrawing(drawingUrl, clip);
  const group = useRef<Group>(null);
  const geometry = useMemo(() => {
    if (state.status !== "ready") return null;
    const positions = wallPositions(state.batches, state.meta.layers.map((l) => (hiddenLayers.includes(l.name) ? "" : l.name)), transform.metresPerUnit);
    if (!positions) return null;
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(positions, 3));
    g.computeVertexNormals();
    return g;
  }, [state, hiddenLayers, transform.metresPerUnit]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  useFrame(() => {
    if (group.current) group.current.position.y = y + (lift?.() ?? 0);
  });
  if (!geometry) return null;
  return (
    <group ref={group} position={[transform.east, y, -transform.north]} rotation={[0, transform.rotation, 0]}>
      <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} scale={transform.metresPerUnit} raycast={() => null}>
        <meshLambertMaterial color="#c7c9e8" side={DoubleSide} />
      </mesh>
    </group>
  );
}
