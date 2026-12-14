import { type ThreeEvent, useThree } from "@react-three/fiber";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { BufferAttribute, BufferGeometry, DoubleSide, Plane, Vector3 } from "three";
import type { AlignmentLine } from "./alignment";

export interface CutPlaneProps {
  line: AlignmentLine;
  chainage: number;
  /** Scene height of the ground under the road at a chainage. */
  groundAt: (chainage: number) => number;
  /** Half the road's width plus some room, in metres. */
  halfWidthM: number;
  /** How far the plane rises above the ground, in metres. */
  heightM: number;
  onChange: (chainage: number) => void;
}

const CUT_COLOR = "#5b50e8";

/**
 * The section cut in the scene: a translucent violet blade across the road at the chainage, square to the alignment,
 * with a bold outline. Drag it (the camera holds still meanwhile) to slide it along the road.
 */
export function CutPlane({ line, chainage, groundAt, halfWidthM, heightM, onChange }: CutPlaneProps): ReactNode {
  const get = useThree((s) => s.get);
  /** The camera controls hold still while the cut is dragged. */
  const held = useRef(false);
  const holdCamera = (hold: boolean) => {
    const controls = get().controls as { enabled: boolean } | null;
    // Only give back what this drag took, so a fly-along that holds the camera keeps it.
    if (!controls || held.current === hold || (hold && !controls.enabled)) return;
    held.current = hold;
    controls.enabled = !hold;
  };
  // Closed mid-drag: give the camera back.
  useEffect(
    () => () => {
      const controls = get().controls as { enabled: boolean } | null;
      if (held.current && controls) controls.enabled = true;
    },
    [get],
  );
  const invalidate = useThree((s) => s.invalidate);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const dragPlane = useRef(new Plane());

  const { fill, outline } = useMemo(() => {
    const [x, y] = line.pointAt(chainage);
    const [dx, dy] = line.directionAt(chainage);
    // Left of travel is (-dy, dx); scene z is -north.
    const lx = -dy * halfWidthM;
    const ly = dx * halfWidthM;
    const base = groundAt(chainage) - 1;
    const top = base + heightM;
    const corners: [number, number, number][] = [
      [x + lx, base, -(y + ly)],
      [x - lx, base, -(y - ly)],
      [x - lx, top, -(y - ly)],
      [x + lx, top, -(y + ly)],
    ];
    const f = new BufferGeometry();
    f.setAttribute("position", new BufferAttribute(new Float32Array(corners.flat()), 3));
    f.setIndex([0, 1, 2, 0, 2, 3]);
    f.computeVertexNormals();
    const o = new BufferGeometry();
    o.setAttribute("position", new BufferAttribute(new Float32Array(corners.flat()), 3));
    return { fill: f, outline: o };
  }, [line, chainage, groundAt, halfWidthM, heightM]);
  useEffect(
    () => () => {
      fill.dispose();
      outline.dispose();
    },
    [fill, outline],
  );
  useEffect(() => invalidate(), [fill, hovered, dragging, invalidate]);
  useEffect(() => () => void (document.body.style.cursor = ""), []);

  const hit = useRef(new Vector3());
  return (
    <group>
      <mesh
        geometry={fill}
        renderOrder={5}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = "ew-resize";
        }}
        onPointerOut={() => {
          setHovered(false);
          if (!dragging) document.body.style.cursor = "";
        }}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          (e.target as Element).setPointerCapture(e.pointerId);
          // Drag over a level plane through the point grabbed.
          dragPlane.current.set(new Vector3(0, 1, 0), -e.point.y);
          holdCamera(true);
          setDragging(true);
        }}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          if (!dragging) return;
          e.stopPropagation();
          if (!e.ray.intersectPlane(dragPlane.current, hit.current)) return;
          onChange(line.chainageNear([hit.current.x, -hit.current.z]));
        }}
        onPointerUp={(e: ThreeEvent<PointerEvent>) => {
          (e.target as Element).releasePointerCapture(e.pointerId);
          holdCamera(false);
          setDragging(false);
          if (!hovered) document.body.style.cursor = "";
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <meshBasicMaterial color={CUT_COLOR} transparent opacity={dragging ? 0.2 : hovered ? 0.16 : 0.1} side={DoubleSide} depthWrite={false} />
      </mesh>
      <lineLoop geometry={outline} renderOrder={6} raycast={() => undefined}>
        <lineBasicMaterial color={CUT_COLOR} transparent opacity={0.9} depthWrite={false} />
      </lineLoop>
    </group>
  );
}
