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
  useFrame(({ camera, size }) => {
    const screen: ([number, number] | null)[] = kms.map((p) => {
      projected.copy(p).project(camera);
      return projected.z > 1 || Math.abs(projected.x) > 1.2 || Math.abs(projected.y) > 1.2 ? null : [((projected.x + 1) / 2) * size.width, ((1 - projected.y) / 2) * size.height];
    });
    const gaps: number[] = [];
    for (let i = 1; i < screen.length; i++) {
      const a = screen[i - 1];
      const b = screen[i];
      if (a && b) gaps.push(Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    if (!gaps.length) return;
    gaps.sort((x, y) => x - y);
    const gapPx = gaps[Math.floor((gaps.length - 1) * GAP_PERCENTILE)]!;
    const step = markerStep(gapPx / 1000);
    if (step === last.current) return;
    last.current = step;
    onStep(step);
  });
  return null;
}
