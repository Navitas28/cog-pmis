import { Crosshair, Expand, Mountain, Ruler, Shrink, Spline, SquareDashed, X } from "lucide-react";
import { GeolocateControl, type LngLatBoundsLike, Map as MapLibre, NavigationControl, ScaleControl, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { BASEMAPS, type BasemapKey, firstLabelLayer, keepOverlays, loadBasemap } from "./basemaps";
import { addIndiaBoundary, styleIndiaBoundary } from "./india";
import { MeasureTool, type MeasureMode, type MeasureState } from "./measure";
import "./map.css";

// MapLibre looks for its worker next to its own module, which bundling moves; point it at the bundled worker.
setWorkerUrl(workerUrl);

export type Bounds = [number, number, number, number];

/** India, for maps with nothing to show yet. */
const INDIA: LngLatBoundsLike = [
  [68.1, 6.5],
  [97.4, 35.7],
];
const BASEMAP_KEY = "pmis.basemap";
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export interface MapViewProps {
  /** Area to show first, [west, south, east, north]; a single point zooms to street level. */
  bounds?: Bounds | null;
  /**
   * Called once the map and its base map have loaded: add sources, layers and handlers here. Ids of sources and layers
   * must start with `pmis-` so they survive base map changes. May return a cleanup function.
   */
  onReady?: (map: MapLibre) => void | (() => void);
  /** Panels and legends drawn over the map (absolutely positioned by the caller). */
  children?: ReactNode;
  className?: string;
  label?: string;
}

/**
 * The map every screen uses (domain model 18, ADR 0009): base map switcher (map, streets, satellite), Survey of India
 * borders, 3D terrain, distance and area measuring, full screen, current location, scale and cursor coordinates.
 * Loaded lazily (see LazyMap), so MapLibre stays out of the main bundle.
 */
// Room around fitted features keeps labels near the edge clear of the scale bar and the map controls. Equal on every
// side, so the fitted features stay centred.
const FIT_PADDING = 80;

export default function MapView({ bounds, onReady, children, className, label = "Map" }: MapViewProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const measureRef = useRef<MeasureTool | null>(null);
  const readyRef = useRef(onReady);
  const [basemap, setBasemap] = useState<BasemapKey>(() => (localStorage.getItem(BASEMAP_KEY) as BasemapKey | null) ?? "light");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [terrain, setTerrain] = useState(false);
  const [measure, setMeasure] = useState<MeasureState>({ mode: null, points: 0, drawing: false, result: null });
  const [fullscreen, setFullscreen] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const initialBounds = useRef(bounds);
  const shownBasemap = useRef(basemap);

  useEffect(() => {
    readyRef.current = onReady;
  }, [onReady]);

  // Create the map once.
  useEffect(() => {
    let map: MapLibre | null = null;
    let cleanup: void | (() => void);
    let cancelled = false;
    const create = (style: StyleSpecification | string) => {
      if (cancelled || !el.current) return;
      const b = initialBounds.current;
      map = new MapLibre({
        container: el.current,
        style,
        bounds: b && b[0] !== b[2] ? (b as LngLatBoundsLike) : b ? undefined : INDIA,
        center: b && b[0] === b[2] ? [b[0], b[1]] : undefined,
        zoom: b && b[0] === b[2] ? 16 : undefined,
        fitBoundsOptions: { padding: FIT_PADDING, maxZoom: 17 },
        attributionControl: { compact: true },
        cooperativeGestures: true,
        maxPitch: 75,
        canvasContextAttributes: { preserveDrawingBuffer: false },
      });
      mapRef.current = map;
      map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
      map.addControl(new GeolocateControl({ positionOptions: { enableHighAccuracy: true }, fitBoundsOptions: { maxZoom: 17 } }), "top-right");
      map.addControl(new ScaleControl({ unit: "metric", maxWidth: 120 }), "bottom-left");
      map.on("mousemove", (e) => setCursor(`${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}`));
      map.getCanvas().addEventListener("mouseleave", () => setCursor(null));
      map.once("load", () => {
        if (!map) return;
        // Start with the attribution folded into its (i) button, so it never covers the map's lower edge.
        const attrib = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
        attrib?.classList.remove("maplibregl-compact-show");
        attrib?.removeAttribute("open");
        addIndiaBoundary(map, shownBasemap.current);
        measureRef.current = new MeasureTool(map, setMeasure);
        cleanup = readyRef.current?.(map);
        setReady(true);
      });
    };
    loadBasemap(shownBasemap.current)
      .then(create)
      .catch(() => {
        // Tiles unreachable (offline site laptop): keep the overlays usable on a plain background.
        setFailed(true);
        create({
          version: 8,
          glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
          sources: {},
          layers: [{ id: "background", type: "background", paint: { "background-color": "#f4f5f8" } }],
        });
      });
    return () => {
      cancelled = true;
      if (typeof cleanup === "function") cleanup();
      measureRef.current?.stop();
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch base map, keeping our overlays and terrain.
  useEffect(() => {
    localStorage.setItem(BASEMAP_KEY, basemap);
    const map = mapRef.current;
    if (!map || !ready || shownBasemap.current === basemap) return;
    let stale = false;
    loadBasemap(basemap)
      .then((style) => {
        if (stale) return;
        shownBasemap.current = basemap;
        map.setStyle(style, { diff: false, transformStyle: keepOverlays });
        map.once("style.load", () => styleIndiaBoundary(map, basemap));
        setFailed(false);
      })
      .catch(() => setFailed(true));
    return () => {
      stale = true;
    };
  }, [basemap, ready]);

  const toggleTerrain = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (terrain) {
      map.setTerrain(null);
      if (map.getLayer("pmis-hillshade")) map.removeLayer("pmis-hillshade");
      map.easeTo({ pitch: 0, duration: 600 });
    } else {
      if (!map.getSource("pmis-dem")) {
        map.addSource("pmis-dem", {
          type: "raster-dem",
          tiles: [TERRAIN_TILES],
          encoding: "terrarium",
          tileSize: 256,
          maxzoom: 15,
          attribution: "Terrain: Mapzen, AWS Open Data",
        });
      }
      if (!map.getLayer("pmis-hillshade")) {
        map.addLayer({ id: "pmis-hillshade", type: "hillshade", source: "pmis-dem", paint: { "hillshade-shadow-color": "#473b2b", "hillshade-exaggeration": 0.35 } }, firstLabelLayer(map.getStyle()));
      }
      map.setTerrain({ source: "pmis-dem", exaggeration: 1.6 });
      map.easeTo({ pitch: 60, duration: 800 });
    }
    setTerrain(!terrain);
  }, [terrain]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen();
  };
  useEffect(() => {
    const h = () => {
      const on = document.fullscreenElement === wrap.current;
      setFullscreen(on);
      const map = mapRef.current;
      if (map) {
        if (on) map.cooperativeGestures.disable();
        else map.cooperativeGestures.enable();
      }
    };
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  const fit = () => {
    const map = mapRef.current;
    const b = bounds ?? null;
    if (!map) return;
    if (!b) map.fitBounds(INDIA, { padding: 24 });
    else if (b[0] === b[2] && b[1] === b[3]) map.flyTo({ center: [b[0], b[1]], zoom: 16 });
    else map.fitBounds(b as LngLatBoundsLike, { padding: FIT_PADDING, maxZoom: 17 });
  };

  const measureButton = (mode: MeasureMode, Icon: typeof Ruler, text: string) => (
    <ToolButton active={measure.mode === mode} onClick={() => (measure.mode === mode ? measureRef.current?.stop() : measureRef.current?.start(mode))} label={text}>
      <Icon className="size-4" />
    </ToolButton>
  );

  return (
    // Isolated: the map's own buttons stack inside the frame, so they pass under the sticky page header.
    <div
      ref={wrap}
      className={cn("pmis-map relative isolate overflow-hidden rounded-xl border border-line bg-slate-100", fullscreen && "rounded-none border-0", className)}
      data-ready={ready}
      data-basemap={basemap}
    >
      {/* MapLibre sets position: relative on its container, so it fills the frame by size, not by inset. */}
      <div className="absolute inset-0">
        <div ref={el} className="h-full w-full" role="region" aria-label={label} />
      </div>

      {/* Base map and tools, top left. */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-col items-start gap-2">
        <div className="pointer-events-auto flex rounded-full bg-white/95 p-0.5 shadow-md ring-1 ring-black/5 backdrop-blur" role="radiogroup" aria-label="Base map">
          {BASEMAPS.map((b) => (
            <button
              key={b.key}
              role="radio"
              aria-checked={basemap === b.key}
              onClick={() => setBasemap(b.key)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-[0.8125rem] font-medium transition-colors",
                basemap === b.key ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-ink",
              )}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className="pointer-events-auto flex gap-1 rounded-full bg-white/95 p-0.5 shadow-md ring-1 ring-black/5 backdrop-blur">
          {measureButton("distance", Spline, "Measure distance")}
          {measureButton("area", SquareDashed, "Measure area")}
          <ToolButton active={terrain} onClick={toggleTerrain} label={terrain ? "Flat view" : "3D terrain"}>
            <Mountain className="size-4" />
          </ToolButton>
          <ToolButton onClick={fit} label="Fit to project">
            <Crosshair className="size-4" />
          </ToolButton>
          <ToolButton onClick={toggleFullscreen} label={fullscreen ? "Exit full screen" : "Full screen"}>
            {fullscreen ? <Shrink className="size-4" /> : <Expand className="size-4" />}
          </ToolButton>
        </div>
        {measure.mode && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl bg-white/95 py-1.5 pl-3 pr-1.5 text-[0.8125rem] shadow-md ring-1 ring-black/5" role="status" aria-label="Measurement">
            <Ruler className="size-4 text-[#e0464b]" />
            <span className="tabular-nums">
              {measure.result ?? (measure.mode === "area" ? "Click at least 3 points" : "Click points along the way")}
              {measure.drawing && measure.points > 1 && <span className="text-muted"> · double-click to finish</span>}
            </span>
            <button onClick={() => measureRef.current?.stop()} className="cursor-pointer rounded-full p-1 hover:bg-slate-100" aria-label="Stop measuring">
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {children}

      {cursor && (
        <div className="pointer-events-none absolute bottom-9 left-2.5 z-10 rounded-md bg-white/85 px-1.5 py-0.5 font-mono text-[0.6875rem] text-slate-700 shadow-sm" aria-hidden>
          {cursor}
        </div>
      )}
      {failed && (
        <div className="absolute inset-x-0 top-14 z-10 mx-auto w-fit rounded-full bg-amber-50 px-3 py-1 text-[0.8125rem] text-warn shadow ring-1 ring-amber-200" role="alert">
          Base map could not load. Check the internet connection; project data is still shown.
        </div>
      )}
      {!ready && !failed && <div className="absolute inset-0 animate-pulse bg-slate-100" aria-hidden />}
    </div>
  );
}

function ToolButton({ active, onClick, label, children }: { active?: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn("cursor-pointer rounded-full p-1.5 transition-colors", active ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-ink")}
    >
      {children}
    </button>
  );
}
