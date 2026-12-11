import type { LayerSpecification, StyleSpecification } from "maplibre-gl";

/**
 * Base maps (ADR 0009). Vector maps come from OpenFreeMap (OpenStreetMap data, free for commercial use, no key).
 * Satellite imagery comes from MapTiler when VITE_MAPTILER_KEY is set, otherwise from Esri World Imagery,
 * whose terms need a licence for production (docs/shortcuts.md).
 *
 * OpenStreetMap draws country borders as they are held on the ground. Maps shown in India must show the borders of
 * the Survey of India, so every style drops OSM's country and disputed borders and draws ours (india.ts) instead.
 */
export type BasemapKey = "light" | "streets" | "satellite";

export const BASEMAPS: { key: BasemapKey; label: string }[] = [
  { key: "light", label: "Map" },
  { key: "streets", label: "Streets" },
  { key: "satellite", label: "Satellite" },
];

const OFM = "https://tiles.openfreemap.org/styles";
const MAPTILER_KEY = import.meta.env.VITE_MAPTILER_KEY as string | undefined;

/** Our own layers and sources start with this, so they survive a base map change (see keepOverlays). */
export const OWN = "pmis-";

/** Our layers drawn under the base map's labels: the India border and hillshade. Everything else of ours goes on top. */
export const UNDER_LABELS = new Set(["pmis-india-line", "pmis-hillshade"]);

const satelliteSource = (): StyleSpecification["sources"][string] =>
  MAPTILER_KEY
    ? { type: "raster", url: `https://api.maptiler.com/tiles/satellite-v2/tiles.json?key=${MAPTILER_KEY}`, tileSize: 512 }
    : {
        type: "raster",
        tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
      };

/** OSM border layers that disagree with the Survey of India: country (admin level 2) and disputed lines. */
function isForeignBorder(l: LayerSpecification) {
  return "source-layer" in l && l["source-layer"] === "boundary" && (l.id === "boundary_2" || l.id === "boundary_disputed" || /disputed|country|admin_level_2/i.test(l.id));
}

/**
 * OpenFreeMap's road shield filters compare `ref_length` as a number, but roads without a reference have none, so
 * MapLibre warns on every tile. Treat a missing length as too long for a shield, which is what MapLibre falls back to.
 */
/** Longer than any shield filter allows, so a road without a reference gets no shield. */
const NO_SHIELD_REF_LENGTH = 99;

function withShieldLengthFallback(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  if (value.length === 2 && value[0] === "get" && value[1] === "ref_length") return ["number", ["coalesce", value, NO_SHIELD_REF_LENGTH]];
  return value.map(withShieldLengthFallback);
}

const cache = new Map<BasemapKey, Promise<StyleSpecification>>();

export function loadBasemap(key: BasemapKey): Promise<StyleSpecification> {
  if (!cache.has(key)) {
    const p = build(key);
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key)!.then((s) => structuredClone(s));
}

async function build(key: BasemapKey): Promise<StyleSpecification> {
  const res = await fetch(`${OFM}/${key === "light" ? "positron" : "liberty"}`);
  if (!res.ok) throw new Error(`Base map style answered ${res.status}`);
  const style = (await res.json()) as StyleSpecification;
  let layers = style.layers
    .filter((l) => !isForeignBorder(l))
    .map((l) => ("filter" in l && l.filter ? ({ ...l, filter: withShieldLengthFallback(l.filter) } as LayerSpecification) : l));
  if (key === "satellite") {
    // Imagery with place and road names on top, light text on a dark halo so it reads over photos.
    layers = layers
      .filter((l) => l.type === "symbol" && !/^poi|one_way|shield/.test(l.id))
      .map((l) => ({
        ...l,
        paint: { ...(l as { paint?: object }).paint, "text-color": "#ffffff", "text-halo-color": "rgba(15, 23, 42, 0.85)", "text-halo-width": 1.4 },
      })) as LayerSpecification[];
    layers.unshift({ id: "satellite", type: "raster", source: "satellite", paint: { "raster-fade-duration": 150 } });
    style.sources = { ...style.sources, satellite: satelliteSource() };
  }
  return { ...style, layers };
}

/** Id of the first label layer, so lines and fills can be inserted under the names. */
export function firstLabelLayer(style: StyleSpecification): string | undefined {
  return style.layers.find((l) => l.type === "symbol" && !l.id.startsWith(OWN))?.id;
}

/**
 * Carries our sources and layers (ids starting with `pmis-`) and the terrain from the old style into the new one when
 * the base map changes, so overlays, their data and their event handlers stay as they were.
 */
export function keepOverlays(prev: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification {
  if (!prev) return next;
  const sources = { ...next.sources };
  for (const [id, src] of Object.entries(prev.sources)) if (id.startsWith(OWN)) sources[id] = src;
  const own = prev.layers.filter((l) => l.id.startsWith(OWN));
  const under = own.filter((l) => UNDER_LABELS.has(l.id));
  const over = own.filter((l) => !UNDER_LABELS.has(l.id));
  const layers = [...next.layers];
  const at = layers.findIndex((l) => l.type === "symbol");
  layers.splice(at < 0 ? layers.length : at, 0, ...under);
  return { ...next, sources, layers: [...layers, ...over], terrain: prev.terrain };
}
