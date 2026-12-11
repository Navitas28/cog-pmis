import { useQuery } from "@tanstack/react-query";
import { formatChainage } from "@pmis/shared";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { type GeoJSONSource, LngLatBounds, Map as MapLibre, Popup, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorNote, PageLoading, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { formatPercent } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { LinearFeatureProps, LinearMap } from "@/lib/types";
import { progressColor } from "./progress-colors";
import { Legend } from "./StackView";

// MapLibre looks for its worker next to its own module, which bundling moves; point it at the bundled worker.
setWorkerUrl(workerUrl);

type F = Feature<Geometry, LinearFeatureProps>;
const DONE = "#4a3fd6";
const WORK = "#dcd9fc";
const STRUCTURES = "__structures";

/** Progress colour steps as a MapLibre expression, matching progressColor(). */
const percentColor = ["step", ["get", "percent"], progressColor(0), 0.0001, progressColor(1), 25.0001, progressColor(26), 50.0001, progressColor(51), 75.0001, progressColor(76), 99.995, progressColor(100)];

/**
 * Road map view (domain model 18): the alignment on a base map, the selected layer's stretches in light violet and
 * the done stretches drawn exactly, per carriageway side. Point structures are coloured by progress.
 */
export function RoadMap({ projectId }: { projectId: string }) {
  const L = useLabels();
  const map = useQuery({ queryKey: ["linear-map", projectId], queryFn: () => api.get<LinearMap>(`/projects/${projectId}/progress/linear`) });
  const [layer, setLayer] = useState<string | null>(null);

  const stats = useMemo(() => {
    const out = new Map<string, number>();
    if (!map.data) return out;
    const keys = [...map.data.layers, STRUCTURES];
    for (const k of keys) {
      const work = map.data.features.features.filter((f) => f.properties.kind === "work" && (k === STRUCTURES ? f.geometry.type === "Point" : f.properties.layer === k));
      const weight = (f: F) => (k === STRUCTURES ? 1 : f.properties.to - f.properties.from);
      const total = work.reduce((s, f) => s + weight(f), 0);
      if (total > 0) out.set(k, work.reduce((s, f) => s + weight(f) * (f.properties.percent ?? 0), 0) / total);
    }
    return out;
  }, [map.data]);
  const selected = layer ?? map.data?.layers.find((l) => stats.has(l)) ?? null;

  if (map.isLoading) return <PageLoading />;
  if (map.error) return <ErrorNote error={map.error} />;
  if (!map.data!.alignment) return <p className="py-8 text-center text-sm text-muted">No alignment yet. Add the road centreline to see work on the map.</p>;

  const options = [...map.data!.layers.filter((l) => stats.has(l)).map((l) => ({ value: l, label: `${L(l)} ${Math.round(stats.get(l)!)}%` }))];
  if (stats.has(STRUCTURES)) options.push({ value: STRUCTURES, label: `${L("structure", "many")} ${Math.round(stats.get(STRUCTURES)!)}%` });
  return (
    <div>
      {options.length > 0 && (
        <div className="mb-4 overflow-x-auto">
          <Segmented value={selected ?? ""} onChange={setLayer} options={options} />
        </div>
      )}
      <MapCanvas data={map.data!} layer={selected} />
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.8125rem] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-6 rounded-full" style={{ background: WORK }} /> {selected === STRUCTURES ? "Alignment" : `${L("layer")} to do`}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-6 rounded-full" style={{ background: DONE }} /> Done (left and right side drawn apart)
        </span>
      </div>
      {selected === STRUCTURES && <Legend />}
    </div>
  );
}

function MapCanvas({ data, layer }: { data: LinearMap; layer: string | null }) {
  const L = useLabels();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!el.current) return;
    const m = new MapLibre({
      container: el.current,
      style: {
        version: 8,
        sources: {
          osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" },
        },
        layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.7, "raster-opacity": 0.85 } }],
      },
      attributionControl: { compact: true },
      cooperativeGestures: true,
    });
    mapRef.current = m;
    m.on("load", () => {
      const empty: FeatureCollection = { type: "FeatureCollection", features: [] };
      m.addSource("alignment", { type: "geojson", data: empty });
      m.addSource("work", { type: "geojson", data: empty });
      m.addSource("done", { type: "geojson", data: empty });
      m.addLayer({ id: "alignment", type: "line", source: "alignment", paint: { "line-color": "#94a3b8", "line-width": 3 }, layout: { "line-cap": "round" } });
      m.addLayer({ id: "work-line", type: "line", source: "work", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": WORK, "line-width": 12 }, layout: { "line-cap": "butt" } });
      m.addLayer({ id: "done-lhs", type: "line", source: "done", filter: ["==", ["get", "lane"], "lhs"], paint: { "line-color": DONE, "line-width": 4, "line-offset": -3 } });
      m.addLayer({ id: "done-rhs", type: "line", source: "done", filter: ["==", ["get", "lane"], "rhs"], paint: { "line-color": DONE, "line-width": 4, "line-offset": 3 } });
      m.addLayer({
        id: "work-point",
        type: "circle",
        source: "work",
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 7, "circle-color": percentColor as never, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
      });
      for (const id of ["work-line", "work-point"]) {
        m.on("mouseenter", id, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", id, () => (m.getCanvas().style.cursor = ""));
      }
      setReady(true);
    });
    return () => {
      m.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // Popups use labels, so they are bound here rather than in the map setup.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const onClick = (e: { lngLat: { lng: number; lat: number }; features?: { properties: Record<string, unknown> }[] }) => {
      const p = e.features?.[0]?.properties as unknown as LinearFeatureProps | undefined;
      if (!p) return;
      const range = p.to > p.from ? `${formatChainage(p.from)} to ${formatChainage(p.to)}` : formatChainage(p.from);
      const html = `<div style="font:13px Inter,system-ui;min-width:200px"><b>${p.itemCode ?? ""} ${p.itemName ?? ""}</b><br/>${p.locationName ?? ""}${p.layer ? ` · ${L(p.layer)}` : ""}<br/>${range}<br/>Done <b>${formatPercent(p.percent ?? 0)}</b>${p.aiPercent !== null && p.aiPercent !== undefined && String(p.aiPercent) !== "null" ? ` · AI ${formatPercent(Number(p.aiPercent))}` : ""}</div>`;
      new Popup({ closeButton: false }).setLngLat(e.lngLat).setHTML(html).addTo(m);
    };
    const onEnter = () => {
      m.getCanvas().style.cursor = "pointer";
    };
    const onLeave = () => {
      m.getCanvas().style.cursor = "";
    };
    for (const layer of ["work-line", "work-point"]) {
      m.on("click", layer, onClick);
      m.on("mouseenter", layer, onEnter);
      m.on("mouseleave", layer, onLeave);
    }
    return () => {
      for (const layer of ["work-line", "work-point"]) {
        m.off("click", layer, onClick);
        m.off("mouseenter", layer, onEnter);
        m.off("mouseleave", layer, onLeave);
      }
    };
  }, [ready, L]);

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !data.alignment) return;
    const coords = data.alignment.geometry.coordinates as [number, number][];
    (m.getSource("alignment") as GeoJSONSource).setData({ type: "Feature", geometry: data.alignment.geometry, properties: {} });
    const bounds = coords.reduce((b, c) => b.extend(c), new LngLatBounds(coords[0]!, coords[0]!));
    m.fitBounds(bounds, { padding: 40, animate: false });
  }, [data.alignment, ready]);

  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const all = data.features.features;
    const structures = layer === STRUCTURES;
    const work = all.filter((f) => f.properties.kind === "work" && (structures ? f.geometry.type === "Point" : f.properties.layer === layer && f.geometry.type !== "Point"));
    const done = structures ? [] : all.filter((f) => f.properties.kind === "done" && f.properties.layer === layer);
    (m.getSource("work") as GeoJSONSource).setData({ type: "FeatureCollection", features: work });
    (m.getSource("done") as GeoJSONSource).setData({ type: "FeatureCollection", features: done });
  }, [data.features, layer, ready]);

  return <div ref={el} className="h-[27.5rem] w-full overflow-hidden rounded-xl border border-line" aria-label="Map" />;
}
