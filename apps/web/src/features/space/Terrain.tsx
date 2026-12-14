import type { SpaceBounds } from "@pmis/shared";
import { useThree } from "@react-three/fiber";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, type MeshStandardMaterial, SRGBColorSpace } from "three";
import { type LocalPoint, type Origin, toLonLat } from "./geometry/frame";
import type { AlignmentLine } from "./road/alignment";
import { type HeightField, type Imagery, loadHeightField, loadImagery } from "./road/terrain-tiles";

/** A rectangle of the local frame, in metres east and north: west, south, east, north. */
export type LocalRect = [number, number, number, number];

/** What the terrain hook gives: the heights once loaded; null while loading, when off, or when the tiles failed. */
export interface TerrainState {
  status: "off" | "loading" | "ready" | "failed";
  field: HeightField | null;
  imagery: Imagery | null;
}

/** Lon/lat of a local point: the tangent plane is linear to well under a metre over a project, so two axes suffice. */
function lonLatMapper(origin: Origin) {
  const [ex, ey] = toLonLat(origin, [1000, 0]);
  const [nx, ny] = toLonLat(origin, [0, 1000]);
  const e = [(ex - origin.lon) / 1000, (ey - origin.lat) / 1000];
  const n = [(nx - origin.lon) / 1000, (ny - origin.lat) / 1000];
  return ([x, y]: LocalPoint): [number, number] => [origin.lon + e[0]! * x + n[0]! * y, origin.lat + e[1]! * x + n[1]! * y];
}

function boundsOfRect(origin: Origin, [w, s, e, n]: LocalRect): SpaceBounds {
  const lonLat = lonLatMapper(origin);
  const corners = [lonLat([w, s]), lonLat([e, s]), lonLat([e, n]), lonLat([w, n])];
  return [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))];
}

/**
 * Loads the Terrarium elevation tiles over a local rectangle (and the satellite imagery when asked). A failed tile, an
 * offline browser or a blocked host gives status "failed" and no field, so the scene keeps its flat ground; nothing is
 * thrown or logged.
 */
export function useTerrain(origin: Origin | null, rect: LocalRect | null, enabled: boolean, satellite: boolean): TerrainState {
  const key = origin && rect ? `${origin.lon},${origin.lat},${rect.map((n) => n.toFixed(0)).join(",")}` : "";
  const [loaded, setLoaded] = useState<{ key: string; field: HeightField | null; failed: boolean } | null>(null);
  const [imagery, setImagery] = useState<{ key: string; imagery: Imagery } | null>(null);

  useEffect(() => {
    if (!enabled || !origin || !rect || loaded?.key === key) return;
    const abort = new AbortController();
    loadHeightField(boundsOfRect(origin, rect), abort.signal).then(
      (field) => setLoaded({ key, field, failed: false }),
      () => !abort.signal.aborted && setLoaded({ key, field: null, failed: true }),
    );
    return () => abort.abort();
    // The key stands for origin and rect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  useEffect(() => {
    if (!enabled || !satellite || !origin || !rect || imagery?.key === key) return;
    const abort = new AbortController();
    loadImagery(boundsOfRect(origin, rect), abort.signal).then(
      (img) => setImagery({ key, imagery: img }),
      () => undefined,
    );
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, satellite]);

  if (!enabled || !origin || !rect) return { status: "off", field: null, imagery: null };
  if (loaded?.key !== key) return { status: "loading", field: null, imagery: null };
  return { status: loaded.failed ? "failed" : "ready", field: loaded.field, imagery: satellite && imagery?.key === key ? imagery.imagery : null };
}

/** The formation's ground along the road: its scene height at a chainage, and the terrain height scene y = 0 stands for. */
export interface GroundProfile {
  /** Metres above sea level at scene y = 0: the lowest point of the road's ground. */
  baseM: number;
  /** Scene height of the road's formation at a chainage, at least 0. */
  at(chainage: number): number;
}

/** Metres between samples of the ground along the road. */
const PROFILE_STEP_M = 10;
/** Half the stretch the profile is averaged over, so the road runs at an even grade over bumps in the tiles. */
const PROFILE_SMOOTH_M = 40;

/**
 * The ground the road sits on: at each chainage the highest of the terrain at the centreline and at both outer edges
 * (so the road rests on the high side and never sinks into a slope), averaged along the road for an even grade.
 */
export function groundProfile(field: HeightField, origin: Origin, line: AlignmentLine, halfWidthM: number): GroundProfile {
  const lonLat = lonLatMapper(origin);
  const count = Math.max(2, Math.ceil(line.lengthM / PROFILE_STEP_M) + 1);
  const span = line.endChainage - line.startChainage;
  const chainageOf = (i: number) => line.startChainage + (span * i) / (count - 1);
  const raw = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const c = chainageOf(i);
    const [x, y] = line.pointAt(c);
    const [dx, dy] = line.directionAt(c);
    // Left of travel is (-dy, dx).
    const heights = [0, 1, -1].map((side) => field.at(...lonLat([x - dy * halfWidthM * side, y + dx * halfWidthM * side])));
    raw[i] = Math.max(...heights);
  }
  const reach = Math.max(1, Math.round(PROFILE_SMOOTH_M / PROFILE_STEP_M));
  const smooth = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - reach); k <= Math.min(count - 1, i + reach); k++, n++) sum += raw[k]!;
    // Never below the ground under the road itself.
    smooth[i] = Math.max(sum / n, raw[i]! - 0.5);
  }
  const baseM = Math.min(...smooth);
  return {
    baseM,
    at(chainage) {
      const f = span ? Math.min(count - 1, Math.max(0, ((chainage - line.startChainage) / span) * (count - 1))) : 0;
      const i = Math.min(count - 2, Math.floor(f));
      const t = f - i;
      return smooth[i]! * (1 - t) + smooth[i + 1]! * t - baseM;
    },
  };
}

export interface TerrainProps {
  origin: Origin;
  /** The local rectangle to cover. */
  rect: LocalRect;
  field: HeightField;
  /** Metres above sea level drawn at scene y = 0 (the ground profile's base). */
  baseM: number;
  /** Satellite imagery draped on the terrain instead of the neutral ground with soft contours; null for neutral. */
  imagery: Imagery | null;
}

/** Vertices along the longer side of the terrain. */
const GRID = 220;
/** Share of the rectangle at each side over which the terrain fades into the background. */
const RIM = 0.14;
/** Metres the terrain sits under the road's ground, so the formation never fights it. */
const SINK_M = 0.35;
const GROUND_TINT = "#e9eaf1";
const CONTOUR_TINT = new Color("#a9a5cf");

/**
 * Ground from the Terrarium elevation tiles the maps use: a height mesh over the rectangle in true scale, a soft neutral
 * matte with thin contour lines at a round interval for its relief (bolder every fifth), or the satellite imagery draped on it, fading into the
 * background at its rim so it has no hard edge.
 */
export function Terrain({ origin, rect, field, baseM, imagery }: TerrainProps): ReactNode {
  const invalidate = useThree((s) => s.invalidate);
  const { geometry, contourM } = useMemo(() => terrainGeometry(origin, rect, field, baseM, imagery), [origin, rect, field, baseM, imagery]);
  const texture = useMemo(() => {
    if (!imagery) return null;
    const t = new CanvasTexture(imagery.canvas as HTMLCanvasElement);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [imagery]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => texture?.dispose(), [texture]);
  useEffect(() => invalidate(), [geometry, texture, invalidate]);

  const onBeforeCompile = useMemo(() => contourShader(baseM, contourM, !!imagery), [baseM, contourM, imagery]);

  return (
    <mesh geometry={geometry} receiveShadow renderOrder={-1} raycast={() => undefined}>
      <meshStandardMaterial
        key={`${imagery ? "imagery" : "neutral"}-${baseM}-${contourM}`}
        color={imagery ? "#ffffff" : GROUND_TINT}
        map={texture}
        roughness={1}
        metalness={0}
        envMapIntensity={imagery ? 0.35 : 0.7}
        transparent
        onBeforeCompile={onBeforeCompile}
      />
    </mesh>
  );
}

function terrainGeometry(origin: Origin, [w, s, e, n]: LocalRect, field: HeightField, baseM: number, imagery: Imagery | null): { geometry: BufferGeometry; contourM: number } {
  const lonLat = lonLatMapper(origin);
  const width = e - w;
  const depth = n - s;
  const cols = width >= depth ? GRID : Math.max(8, Math.round((GRID * width) / depth));
  const rows = depth >= width ? GRID : Math.max(8, Math.round((GRID * depth) / width));
  const count = (cols + 1) * (rows + 1);
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const rim = new Float32Array(count);
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++, k++) {
      const u = i / cols;
      const v = j / rows;
      const x = w + width * u;
      const y = s + depth * v;
      const ll = lonLat([x, y]);
      positions[k * 3] = x;
      positions[k * 3 + 1] = field.at(...ll);
      positions[k * 3 + 2] = -y;
      const [iu, iv] = imagery ? imagery.uvOf(...ll) : [u, v];
      uvs[k * 2] = iu;
      // Textures run bottom up in three.js; imagery rows run top down.
      uvs[k * 2 + 1] = imagery ? 1 - iv : iv;
      const edge = Math.min(u, 1 - u, v, 1 - v);
      rim[k] = 1 - Math.min(1, edge / RIM);
    }
  }
  // The tiles carry a metre or so of noise: two passes of a 3 x 3 blur smooth it into ground, not static.
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = positions[i * 3 + 1]!;
  blur(heights, cols + 1, rows + 1);
  blur(heights, cols + 1, rows + 1);
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < count; i++) {
    positions[i * 3 + 1] = heights[i]! - baseM - SINK_M;
    low = Math.min(low, heights[i]!);
    high = Math.max(high, heights[i]!);
  }
  const indices = new Uint32Array(cols * rows * 6);
  let t = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      // Rows run north (-z), so (a, b, c) winds counter-clockwise seen from above.
      indices.set([a, b, c, b, d, c], t);
      t += 6;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setAttribute("uv", new BufferAttribute(uvs, 2));
  g.setAttribute("rim", new BufferAttribute(rim, 1));
  g.setIndex(new BufferAttribute(indices, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  // About ten contours over the relief, at a round interval of at least 2 m.
  return { geometry: g, contourM: Math.max(2, niceStep((high - low) / 10)) };
}

/** A round step near `x`: 1, 2 or 5 times a power of ten (grids, contours). */
export function niceStep(x: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1e-6, x)));
  const f = x / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

/** A 3 x 3 box blur of a grid in place, edges held. */
function blur(h: Float32Array, w: number, rows: number) {
  const src = h.slice();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= rows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += src[yy * w + xx]!;
          n++;
        }
      }
      h[y * w + x] = sum / n;
    }
  }
}

/** Contour lines in the fragment shader by height above sea level, and the fade at the rim. */
function contourShader(baseM: number, contourM: number, imagery: boolean) {
  return (shader: Parameters<MeshStandardMaterial["onBeforeCompile"]>[0]) => {
    shader.uniforms.uBase = { value: baseM - SINK_M };
    shader.uniforms.uContour = { value: CONTOUR_TINT };
    shader.uniforms.uContourStrength = { value: imagery ? 0.18 : 0.5 };
    shader.uniforms.uInterval = { value: contourM };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float rim;\nvarying float vRim;\nvarying float vHeight;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRim = rim;\nvHeight = position.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uBase;\nuniform vec3 uContour;\nuniform float uContourStrength;\nuniform float uInterval;\nvarying float vRim;\nvarying float vHeight;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float hAbs = vHeight + uBase;
        float fw = max(fwidth(hAbs), 1e-4);
        float minor = 1.0 - smoothstep(0.0, fw * 1.1, abs(fract(hAbs / uInterval + 0.5) - 0.5) * uInterval);
        float major = 1.0 - smoothstep(0.0, fw * 1.4, abs(fract(hAbs / (uInterval * 5.0) + 0.5) - 0.5) * uInterval * 5.0);
        // Contours fade out where they would crowd into a smear (steep or far).
        float crowd = 1.0 - smoothstep(0.18, 0.45, fw / uInterval);
        diffuseColor.rgb = mix(diffuseColor.rgb, uContour, uContourStrength * crowd * max(minor * 0.45, major));
        diffuseColor.a *= 1.0 - smoothstep(0.0, 1.0, vRim);`,
      );
  };
}
