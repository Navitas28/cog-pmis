import { Color, DataTexture, MeshStandardMaterial, NearestFilter, RGFormat, UnsignedByteType, Vector2 } from "three";
import { BEHIND_COLOR } from "@/features/project/progress-colors";

/**
 * Tints of the pavement layers by their place in the stack, bottom up: earth, sand and stone below, bitumen dark on
 * top, so the sandwich reads like a pavement section drawing whatever the pack calls its layers. A stack of another
 * size takes evenly spaced stops along the same ramp.
 */
const RAMP = ["#c49a6c", "#dcc08a", "#9fa3ab", "#5d5a6b", "#2f2c3a"].map((c) => new Color(c));

export function layerTint(index: number, count: number): Color {
  if (count <= 1) return RAMP.at(-1)!.clone();
  const f = (index / (count - 1)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(f));
  return RAMP[i]!.clone().lerp(RAMP[i + 1]!, f - i);
}

/** The tint of a stretch not laid yet: the layer's own, washed out almost to white, so the stack still reads. */
export function paleTint(tint: Color): Color {
  return tint.clone().lerp(new Color("#ffffff"), 0.8);
}

/** Coverage texels per ribbon: under a metre each on a 5 km road, 5 m on a 40 km one (8192 is every WebGL2 GPU's floor in practice). */
export const COVERAGE_TEXELS = 8192;

/** A 1D texture of a ribbon's coverage: red is done, green is planned done by the frame date (coverageTexture, 0 or 255). */
export function coverageDataTexture(): DataTexture {
  const t = new DataTexture(new Uint8Array(COVERAGE_TEXELS * 2), COVERAGE_TEXELS, 1, RGFormat, UnsignedByteType);
  // Crisp edges where a stretch starts and ends: a texel is a metre or so.
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Writes done and planned texels into a coverage texture in place: no new texture, no new geometry. */
export function writeCoverage(texture: DataTexture, done: Uint8Array, planned: Uint8Array): void {
  const data = texture.image.data as Uint8Array;
  for (let i = 0; i < COVERAGE_TEXELS; i++) {
    data[i * 2] = done[i] ?? 0;
    data[i * 2 + 1] = planned[i] ?? 0;
  }
  texture.needsUpdate = true;
}

/** The uniforms of a ribbon's material, changed in place by the corridor each frame. */
export interface RibbonUniforms {
  uCoverage: { value: DataTexture };
  /** First chainage and chainage span of the texture. */
  uSpan: { value: Vector2 };
  uTint: { value: Color };
  uPale: { value: Color };
  uBehind: { value: Color };
  /** 1 shows the hatch on stretches planned done but not done; 0 hides it. */
  uPlanned: { value: number };
  uCarriagewayV: { value: number };
  /** The selected node's chainage range on this ribbon ([-1, -1] for none), and the hovered one. */
  uSelect: { value: Vector2 };
  uHover: { value: Vector2 };
  /** The section cut's chainage, -1e9 without one. */
  uCut: { value: number };
  /** 0-1: a layer fading out as it is hidden. */
  uOpacity: { value: number };
}

const SELECT_COLOR = new Color("#5b50e8");
const HOVER_COLOR = new Color("#8f87ee");
const NONE = () => new Vector2(-1, -1);

/**
 * A lit, shadowed standard material that colours a ribbon from its coverage texture by chainage (the ribbon's `u`):
 * the layer's tint where done, its pale tint where not, an amber hatch where it was planned done by the frame date but
 * is not, a slightly darker shoulder beyond the carriageway (`v` above carriagewayV), and violet bands over the
 * selected and hovered nodes' stretches. Lighting, environment and ambient occlusion work as on any standard material.
 */
export function ribbonMaterial(texture: DataTexture, tint: Color, carriagewayV: number, boost: WidthBoost): { material: MeshStandardMaterial; uniforms: RibbonUniforms } {
  const uniforms: RibbonUniforms = {
    uCoverage: { value: texture },
    uSpan: { value: new Vector2(0, 1) },
    uTint: { value: tint },
    uPale: { value: paleTint(tint) },
    uBehind: { value: new Color(BEHIND_COLOR) },
    uPlanned: { value: 1 },
    uCarriagewayV: { value: carriagewayV },
    uSelect: { value: NONE() },
    uHover: { value: NONE() },
    uCut: { value: -1e9 },
    uOpacity: { value: 1 },
  };
  const material = new MeshStandardMaterial({ roughness: 0.82, metalness: 0, envMapIntensity: 0.85, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
  material.defines = { USE_UV: "" };
  material.customProgramCacheKey = () => "pmis-road-ribbon";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    widenWithDistance(shader, boost);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D uCoverage;
        uniform vec2 uSpan;
        uniform vec3 uTint;
        uniform vec3 uPale;
        uniform vec3 uBehind;
        uniform float uPlanned;
        uniform float uCarriagewayV;
        uniform vec2 uSelect;
        uniform vec2 uHover;
        uniform float uCut;
        uniform float uOpacity;
        float inRange(vec2 r, float c) { return step(r.x, c) * (1.0 - step(r.y, c)); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float chainage = vUv.x;
        vec2 cov = texture2D(uCoverage, vec2((chainage - uSpan.x) / uSpan.y, 0.5)).rg;
        vec3 col = mix(uPale, uTint, cov.r);
        // Planned done by now but not done: amber hatching at 45 degrees, 3 m apart, across the top.
        float behind = uPlanned * cov.g * (1.0 - cov.r);
        float across = vUv.y * 8.0;
        float stripe = abs(fract((chainage + across) / 3.0) - 0.5);
        float hatch = 1.0 - smoothstep(0.17, 0.22, stripe);
        col = mix(col, uBehind, behind * mix(0.1, 0.62, hatch));
        // The shoulder a little darker than the carriageway beside it.
        col *= mix(1.0, 0.88, step(uCarriagewayV, vUv.y));
        // Selection and hover: a violet wash over the node's stretch.
        float selected = inRange(uSelect, chainage);
        float hovered = inRange(uHover, chainage) * (1.0 - selected);
        col = mix(col, ${glsl(SELECT_COLOR)}, selected * 0.38);
        col = mix(col, ${glsl(HOVER_COLOR)}, hovered * 0.22);
        // The section cut: a crisp violet line across every layer, a pixel or two wide at any distance.
        float cut = 1.0 - smoothstep(0.0, fwidth(chainage) * 1.6, abs(chainage - uCut));
        col = mix(col, ${glsl(SELECT_COLOR)}, cut);
        diffuseColor.rgb = col;
        diffuseColor.a *= uOpacity;`,
      );
  };
  return { material, uniforms };
}

/**
 * Keeps the road readable from afar: uniforms shared by every ribbon and the median. Each vertex moves out from its
 * centreline point (the `centre` attribute) so the road's full width spans at least uMinWidthPx on screen, easing back
 * to true width as the camera comes close. Only the drawing widens; picking and shadows use the true geometry. The road's
 * group moves only up and down, so local x and z are world x and z here. Far from the camera a widened road can fold on a
 * bend tighter than its widened width; at that size it is a few pixels.
 */
export interface WidthBoost {
  /** The road's full width in metres. */
  uWidthM: { value: number };
  /** Pixels a metre spans one metre from the camera: viewport height / (2 tan(fov / 2)). */
  uPixelsAtOneMetre: { value: number };
  uMinWidthPx: { value: number };
}

/** The least on-screen width of the whole road, in pixels. */
const MIN_ROAD_WIDTH_PX = 16;

export function widthBoost(widthM: number): WidthBoost {
  // The lens is set before the first render (setWidthBoostLens); 800 px a metre at one metre is a 900 px canvas at 35 degrees.
  return { uWidthM: { value: widthM }, uPixelsAtOneMetre: { value: 800 }, uMinWidthPx: { value: MIN_ROAD_WIDTH_PX } };
}

/** Follows the canvas size and lens, each frame (cheap: a number). */
export function setWidthBoostLens(boost: WidthBoost, viewportHeightPx: number, fovDeg: number): void {
  boost.uPixelsAtOneMetre.value = viewportHeightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
}

/** Patches a standard material's vertex shader to widen the road with distance (WidthBoost). */
export function widenWithDistance(shader: Parameters<MeshStandardMaterial["onBeforeCompile"]>[0], boost: WidthBoost): void {
  Object.assign(shader.uniforms, boost);
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
      attribute vec2 centre;
      uniform float uWidthM;
      uniform float uPixelsAtOneMetre;
      uniform float uMinWidthPx;`,
    )
    .replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      {
        vec3 centreWorld = (modelMatrix * vec4(centre.x, transformed.y, centre.y, 1.0)).xyz;
        float widthPx = uWidthM * uPixelsAtOneMetre / max(distance(cameraPosition, centreWorld), 1e-3);
        float widen = max(1.0, uMinWidthPx / widthPx);
        transformed.xz = centre + (transformed.xz - centre) * widen;
      }`,
    );
}

const glsl = (c: Color) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;

/** The neutral median strip: a light warm grey concrete, matte. */
export const MEDIAN_COLOR = "#d6d4dc";

/** Sets what a ribbon highlights: the selected and hovered stretches, the cut, the planned hatch. */
export function setRibbonMarks(u: RibbonUniforms, marks: { select: [number, number]; hover: [number, number]; cut: number | null; planned: boolean }): void {
  u.uSelect.value.set(...marks.select);
  u.uHover.value.set(...marks.hover);
  u.uCut.value = marks.cut ?? -1e9;
  u.uPlanned.value = marks.planned ? 1 : 0;
}

/** Fades a ribbon; it turns transparent only while faded, so a shown road keeps writing depth. */
export function setRibbonOpacity(r: { uniforms: RibbonUniforms; material: MeshStandardMaterial }, opacity: number): void {
  r.uniforms.uOpacity.value = opacity;
  const transparent = opacity < 0.999;
  if (r.material.transparent === transparent) return;
  r.material.transparent = transparent;
  r.material.depthWrite = !transparent;
  r.material.needsUpdate = true;
}
