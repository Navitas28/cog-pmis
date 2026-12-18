import { Html, Line } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";

/** A point marked on the drawing, in the drawing's own coordinates. */
export interface CadMarker {
  x: number;
  y: number;
  label: string;
}

/** A click that moved more than this many pixels between down and up was a pan. */
const CLICK_SLOP_PX = 5;

/**
 * Picking a point on a drawing (ADR 0039): a click on the flat view gives the drawing coordinates under the cursor, and
 * markers show the points already picked. The plane is invisible and far bigger than any drawing; a drag pans instead.
 */
export function PickLayer({ onPick, markers, outlines }: { onPick?: (p: [number, number]) => void; markers?: CadMarker[]; outlines?: number[][] }) {
  return (
    <>
      {onPick && (
        <mesh
          position={[0, 0, -1]}
          frustumCulled={false}
          onClick={(e: ThreeEvent<MouseEvent>) => {
            if (e.delta <= CLICK_SLOP_PX) onPick([e.point.x, e.point.y]);
          }}
        >
          <planeGeometry args={[1e9, 1e9]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
      {outlines?.map((ring, i) => (
        <Line key={i} points={[...Array.from({ length: ring.length / 2 }, (_, k) => [ring[k * 2]!, ring[k * 2 + 1]!, 0.5] as [number, number, number]), [ring[0]!, ring[1]!, 0.5]]} color="#5b50e8" lineWidth={2.5} depthTest={false} />
      ))}
      {markers?.map((m) => (
        <Html key={m.label} position={[m.x, m.y, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
          <span className="flex flex-col items-center">
            <span className="size-3 rounded-full border-2 border-white bg-brand-600 shadow" />
            <span className="mt-0.5 rounded bg-white/90 px-1 text-xs font-semibold text-brand-700 shadow">{m.label}</span>
          </span>
        </Html>
      ))}
    </>
  );
}
