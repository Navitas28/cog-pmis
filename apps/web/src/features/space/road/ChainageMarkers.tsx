import { useFrame } from "@react-three/fiber";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import type { AlignmentLine } from "./alignment";
import { markerChainages, markerStep } from "./markers";

export interface ChainageMarkersProps {
  line: AlignmentLine;
  chainages: number[];
  /** Scene height of the road's top at a chainage. */
  topAt: (chainage: number) => number;
  /** How far the posts rise above the road's top, in metres. */
  heightM: number;
}

/** Thin posts over the road's centreline at each marker chainage; their labels float on top (Labels). */
export function ChainageMarkers({ line, chainages, topAt, heightM }: ChainageMarkersProps): ReactNode {
  const geometry = useMemo(() => {
    const positions = new Float32Array(chainages.length * 6);
    chainages.forEach((c, i) => {
      const [x, y] = line.pointAt(c);
      const top = topAt(c);
      positions.set([x, top, -y, x, top + heightM, -y], i * 6);
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(positions, 3));
    return g;
  }, [line, chainages, topAt, heightM]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} raycast={() => undefined}>
      <lineBasicMaterial color="#6a60ee" transparent opacity={0.55} depthWrite={false} />
    </lineSegments>
  );
}

const projected = new Vector3();

/** Which on-screen gap between neighbouring km markers sets the step: a low share, so the far, crowded end counts. */
const GAP_PERCENTILE = 0.3;

/**
 * Inside the canvas: measures how far apart neighbouring km markers stand on screen (a low percentile of the gaps
 * between those in view, so the far end of a road seen along its length counts) and reports the marker step that keeps
 * them a clear gap apart (markers.ts) whenever it changes, so markers thin out as the road shrinks on screen.
 */
export function MarkerSpacing({ line, topAt, onStep }: { line: AlignmentLine; topAt: (chainage: number) => number; onStep: (stepM: number) => void }): null {
  const last = useRef(0);
  const kms = useMemo(
    () =>
      markerChainages(line.startChainage, line.endChainage, 1000).map((c) => {
        const [x, y] = line.pointAt(c);
        return new Vector3(x, topAt(c), -y);
      }),
    [line, topAt],
  );
  // Buffers reused every frame: screen x, y and whether in view per km marker, and the gaps between neighbours.
  const buffers = useRef<{ x: Float64Array; y: Float64Array; shown: Uint8Array; gaps: Float64Array } | null>(null);
  useFrame(({ camera, size }) => {
    if (buffers.current?.x.length !== kms.length) buffers.current = { x: new Float64Array(kms.length), y: new Float64Array(kms.length), shown: new Uint8Array(kms.length), gaps: new Float64Array(kms.length) };
    const { x, y, shown, gaps } = buffers.current;
    let count = 0;
    for (let i = 0; i < kms.length; i++) {
      projected.copy(kms[i]!).project(camera);
      shown[i] = projected.z <= 1 && Math.abs(projected.x) <= 1.2 && Math.abs(projected.y) <= 1.2 ? 1 : 0;
      x[i] = ((projected.x + 1) / 2) * size.width;
      y[i] = ((1 - projected.y) / 2) * size.height;
      if (i > 0 && shown[i] && shown[i - 1]) gaps[count++] = Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
    }
    // Fewer than two km markers in view: the camera is close in, every km has room.
    let step = 1000;
    if (count) {
      const used = gaps.subarray(0, count).sort();
      step = markerStep(used[Math.floor((count - 1) * GAP_PERCENTILE)]! / 1000);
    }
    if (step === last.current) return;
    last.current = step;
    onStep(step);
  });
  return null;
}
