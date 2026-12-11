import { useQuery } from "@tanstack/react-query";
import { formatChainage } from "@pmis/shared";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { Layers } from "lucide-react";
import type { GeoJSONSource, Map as MapLibre, MapLayerMouseEvent } from "maplibre-gl";
import { Popup } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { esc, lineLength, metresPerPixel, nearestOnLine, pointAlong, type Pos, sideOf, sliceLine } from "@/components/map/geo";
import MapView from "@/components/map/MapView";
import { addPhotoLayers, bindPhotoPins, PHOTO_COLOR, PHOTO_LAYERS, type PhotoPins, setPhotoPins } from "@/components/map/photos";
import { PhotoViewer, type ViewerPhoto } from "@/components/media/PhotoViewer";
import { ErrorNote, PageLoading, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatPercent } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { LinearFeatureProps, LinearMap, ObservationRow } from "@/lib/types";
import { progressColor } from "./progress-colors";
import { Legend } from "./StackView";

type F = Feature<Geometry, LinearFeatureProps>;
const DONE = "#4a3fd6";
const WORK = "#dcd9fc";
const AI = "#7a3ec8";
const STRUCTURES = "__structures";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Progress colour steps as a MapLibre expression, matching progressColor(). */
const percentColor = [
  "step",
  ["get", "percent"],
  progressColor(0),
  0.0001,
  progressColor(1),
  25.0001,
  progressColor(26),
  50.0001,
  progressColor(51),
  75.0001,
  progressColor(76),
  99.995,
  progressColor(100),
];
const byZoom = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b] as unknown as number;

type Overlay = "progress" | "photos" | "observations" | "km";

/**
 * Road map view (domain model 18): the alignment on a base map, the selected layer's stretches in light violet and the
 * done stretches drawn exactly, per carriageway side; point structures coloured by progress; km posts; geotagged photos
 * in clusters; AI observations over the stretch they cover. Hovering near the alignment reads out the chainage.
 */
export default function RoadMap({ projectId }: { projectId: string }) {
  const L = useLabels();
  const map = useQuery({ queryKey: ["linear-map", projectId], queryFn: () => api.get<LinearMap>(`/projects/${projectId}/progress/linear`) });
  const photos = useQuery({ queryKey: ["media-geo", projectId], queryFn: () => api.get<PhotoPins>(`/projects/${projectId}/media/geo`) });
  const observations = useQuery({ queryKey: ["observations", projectId, "open"], queryFn: () => api.get<ObservationRow[]>(`/projects/${projectId}/observations?status=open`) });
  const [layer, setLayer] = useState<string | null>(null);

  const stats = useMemo(() => {
    const out = new Map<string, number>();
    if (!map.data) return out;
    for (const k of [...map.data.layers, STRUCTURES]) {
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
  if (!map.data!.alignment) return null;

  const options = [...map.data!.layers.filter((l) => stats.has(l)).map((l) => ({ value: l, label: `${L(l)} ${Math.round(stats.get(l)!)}%` }))];
  if (stats.has(STRUCTURES)) options.push({ value: STRUCTURES, label: `${L("structure", "many")} ${Math.round(stats.get(STRUCTURES)!)}%` });
  return (
    <div>
      {options.length > 0 && (
        <div className="mb-4 overflow-x-auto">
          <Segmented value={selected ?? ""} onChange={setLayer} options={options} />
        </div>
      )}
      <RoadCanvas projectId={projectId} data={map.data!} layer={selected} photos={photos.data ?? null} observations={observations.data ?? []} />
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.8125rem] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-6 rounded-full" style={{ background: WORK }} /> {selected === STRUCTURES ? "Alignment" : `${L("layer")} to do`}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-6 rounded-full" style={{ background: DONE }} /> Done (left and right side drawn apart)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-6 rounded-full border-t-2 border-dashed" style={{ borderColor: AI }} /> AI observation
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-full border-2 border-white shadow" style={{ background: PHOTO_COLOR }} /> Photo
        </span>
      </div>
      {selected === STRUCTURES && <Legend />}
    </div>
  );
}

function RoadCanvas({ projectId, data, layer, photos, observations }: { projectId: string; data: LinearMap; layer: string | null; photos: PhotoPins | null; observations: ObservationRow[] }) {
  const L = useLabels();
  const [map, setMap] = useState<MapLibre | null>(null);
  const [shown, setShown] = useState<Record<Overlay, boolean>>({ progress: true, photos: true, observations: true, km: true });
  const [panel, setPanel] = useState(false);
  const [readout, setReadout] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ list: ViewerPhoto[]; index: number } | null>(null);
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  const alignment = data.alignment!;
  const coords = alignment.geometry.coordinates as Pos[];
  const total = useMemo(() => lineLength(coords), [coords]);
  const span = alignment.endChainage - alignment.startChainage;
  /** Metres along the drawn line for a chainage, in proportion, as the server places stretches. */
  const alongOf = useCallback((ch: number) => ((ch - alignment.startChainage) / span) * total, [alignment.startChainage, span, total]);

  const bounds = useMemo(() => {
    const xs = coords.map((c) => c[0]);
    const ys = coords.map((c) => c[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number];
  }, [coords]);

  const onReady = useCallback((m: MapLibre) => {
    m.addSource("pmis-alignment", { type: "geojson", data: EMPTY });
    m.addSource("pmis-work", { type: "geojson", data: EMPTY });
    m.addSource("pmis-done", { type: "geojson", data: EMPTY });
    m.addSource("pmis-km", { type: "geojson", data: EMPTY });
    m.addSource("pmis-obs", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "pmis-alignment-casing",
      type: "line",
      source: "pmis-alignment",
      paint: { "line-color": "#ffffff", "line-width": byZoom(5, 9), "line-opacity": 0.9 },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-alignment",
      type: "line",
      source: "pmis-alignment",
      paint: { "line-color": "#64748b", "line-width": byZoom(2.5, 5) },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-work-line",
      type: "line",
      source: "pmis-work",
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": WORK, "line-width": byZoom(9, 22) },
      layout: { "line-cap": "butt", "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-done-lhs",
      type: "line",
      source: "pmis-done",
      filter: ["==", ["get", "lane"], "lhs"],
      paint: { "line-color": DONE, "line-width": byZoom(3.5, 9), "line-offset": byZoom(-2.5, -6) },
      layout: { "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-done-rhs",
      type: "line",
      source: "pmis-done",
      filter: ["==", ["get", "lane"], "rhs"],
      paint: { "line-color": DONE, "line-width": byZoom(3.5, 9), "line-offset": byZoom(2.5, 6) },
      layout: { "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-work-point",
      type: "circle",
      source: "pmis-work",
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": byZoom(6, 10), "circle-color": percentColor as never, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
    });
    m.addLayer({
      id: "pmis-obs-line",
      type: "line",
      source: "pmis-obs",
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": AI, "line-width": byZoom(2.5, 4), "line-dasharray": [1.5, 1.2], "line-offset": byZoom(9, 20) },
    });
    m.addLayer({
      id: "pmis-obs-point",
      type: "circle",
      source: "pmis-obs",
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 6, "circle-color": AI, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
    });
    m.addLayer({ id: "pmis-km-dot", type: "circle", source: "pmis-km", paint: { "circle-radius": 3, "circle-color": "#ffffff", "circle-stroke-color": "#334155", "circle-stroke-width": 1.5 } });
    m.addLayer({
      id: "pmis-km-label",
      type: "symbol",
      source: "pmis-km",
      layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, -1.1], "text-allow-overlap": false },
      paint: { "text-color": "#1e293b", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      minzoom: 10,
    });
    addPhotoLayers(m);
    setMap(m);
  }, []);

  // Data into the sources.
  useEffect(() => {
    if (!map) return;
    (map.getSource("pmis-alignment") as GeoJSONSource).setData({ type: "Feature", geometry: alignment.geometry, properties: {} });
    const km: Feature[] = [];
    for (let k = Math.ceil(alignment.startChainage / 1000); k * 1000 <= alignment.endChainage; k++) {
      km.push({ type: "Feature", properties: { label: `km ${k}` }, geometry: { type: "Point", coordinates: pointAlong(coords, alongOf(k * 1000)) } });
    }
    (map.getSource("pmis-km") as GeoJSONSource).setData({ type: "FeatureCollection", features: km });
  }, [map, alignment, coords, alongOf]);

  useEffect(() => {
    if (!map) return;
    const all = data.features.features;
    const structures = layer === STRUCTURES;
    const work = all.filter((f) => f.properties.kind === "work" && (structures ? f.geometry.type === "Point" : f.properties.layer === layer && f.geometry.type !== "Point"));
    const done = structures ? [] : all.filter((f) => f.properties.kind === "done" && f.properties.layer === layer);
    (map.getSource("pmis-work") as GeoJSONSource).setData({ type: "FeatureCollection", features: work });
    (map.getSource("pmis-done") as GeoJSONSource).setData({ type: "FeatureCollection", features: done });
  }, [map, data.features, layer]);

  useEffect(() => {
    if (!map) return;
    setPhotoPins(map, photos);
  }, [map, photos]);

  useEffect(() => {
    if (!map) return;
    const features: Feature[] = [];
    for (const o of observations) {
      const props = {
        id: o.id,
        itemCode: o.itemCode,
        itemName: o.itemName,
        layer: o.layer,
        estimated: o.estimatedPercent,
        reported: o.reportedPercent,
        confidence: o.confidence,
        status: o.status,
        stale: o.stale,
        capturedAt: o.capturedAt,
      };
      const from = o.fromChainage === null ? null : Number(o.fromChainage);
      const to = o.toChainage === null ? null : Number(o.toChainage);
      if (from !== null && to !== null && to > from) {
        features.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: sliceLine(coords, alongOf(from), alongOf(to)) } });
      } else if (from !== null) {
        features.push({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: pointAlong(coords, alongOf(from)) } });
      }
    }
    (map.getSource("pmis-obs") as GeoJSONSource).setData({ type: "FeatureCollection", features });
  }, [map, observations, coords, alongOf]);

  // Overlay visibility.
  useEffect(() => {
    if (!map) return;
    const groups: Record<Overlay, string[]> = {
      progress: ["pmis-work-line", "pmis-done-lhs", "pmis-done-rhs", "pmis-work-point"],
      photos: PHOTO_LAYERS,
      observations: ["pmis-obs-line", "pmis-obs-point"],
      km: ["pmis-km-dot", "pmis-km-label"],
    };
    for (const [k, ids] of Object.entries(groups)) for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", shown[k as Overlay] ? "visible" : "none");
  }, [map, shown]);

  // Clicks, hovers and the chainage readout. Popups use labels, so they are bound here rather than in the map setup.
  useEffect(() => {
    if (!map) return;
    const popup = (e: MapLayerMouseEvent, html: string) => new Popup({ closeButton: true, maxWidth: "280px" }).setLngLat(e.lngLat).setHTML(html).addTo(map);
    const onWork = (e: MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties as unknown as LinearFeatureProps | undefined;
      if (!p) return;
      const range = p.to > p.from ? `${formatChainage(p.from)} to ${formatChainage(p.to)}` : formatChainage(p.from);
      const ai = p.aiPercent !== null && p.aiPercent !== undefined && String(p.aiPercent) !== "null" ? ` · AI ${formatPercent(Number(p.aiPercent))}` : "";
      popup(
        e,
        `<div class="pmis-popup-title">${esc(p.itemCode)} ${esc(p.itemName)}</div><div class="pmis-popup-muted">${esc(p.locationName)}${p.layer ? ` · ${esc(L(p.layer))}` : ""}</div><div>${esc(range)}</div><div>Done <b>${formatPercent(p.percent ?? 0)}</b>${esc(ai)}</div>`,
      );
    };
    const onObs = (e: MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties as Record<string, unknown> | undefined;
      if (!p) return;
      const status = p.stale === true || p.stale === "true" ? "Out of date" : p.status === "shown" ? "Shown" : "Waiting for review";
      popup(
        e,
        `<div class="pmis-popup-title">AI: ${esc(p.itemCode)} ${esc(p.itemName)}</div><div class="pmis-popup-muted">${p.layer ? `${esc(L(String(p.layer)))} · ` : ""}${esc(formatDate(String(p.capturedAt)))}</div><div>AI <b>${formatPercent(Number(p.estimated))}</b> · site ${formatPercent(Number(p.reported))} · confidence ${Math.round(Number(p.confidence) * 100)}%</div><div class="pmis-popup-muted">${status}</div><a class="pmis-popup-link" href="/projects/${esc(projectId)}/observations">Review AI observations</a>`,
      );
    };
    const pointer = () => (map.getCanvas().style.cursor = "pointer");
    const unpointer = () => (map.getCanvas().style.cursor = "");
    const onMove = (e: { lngLat: { lng: number; lat: number }; point: { x: number; y: number } }) => {
      const p: Pos = [e.lngLat.lng, e.lngLat.lat];
      const n = nearestOnLine(coords, p);
      if (n.offset / metresPerPixel(p[1], map.getZoom()) > 36) return setReadout(null);
      const ch = alignment.startChainage + (n.along / total) * span;
      const off = n.offset < 1 ? "on the centreline" : `${Math.round(n.offset)} m ${sideOf(coords, p, n.along) === "left" ? "left (LHS)" : "right (RHS)"}`;
      setReadout(`${L("chainage")} ${formatChainage(Math.round(ch))} · ${off}`);
    };
    const bindings: [string, string, (e: MapLayerMouseEvent) => void][] = [
      ["click", "pmis-work-line", onWork],
      ["click", "pmis-work-point", onWork],
      ["click", "pmis-obs-line", onObs],
      ["click", "pmis-obs-point", onObs],
    ];
    for (const [ev, id, fn] of bindings) map.on(ev as "click", id, fn);
    const hoverable = ["pmis-work-line", "pmis-work-point", "pmis-obs-line", "pmis-obs-point"];
    for (const id of hoverable) {
      map.on("mouseenter", id, pointer);
      map.on("mouseleave", id, unpointer);
    }
    map.on("mousemove", onMove);
    const unbindPhotos = bindPhotoPins(
      map,
      projectId,
      () => photosRef.current,
      (list, index) => setViewing({ list, index }),
    );
    return () => {
      unbindPhotos();
      for (const [ev, id, fn] of bindings) map.off(ev as "click", id, fn);
      for (const id of hoverable) {
        map.off("mouseenter", id, pointer);
        map.off("mouseleave", id, unpointer);
      }
      map.off("mousemove", onMove);
    };
  }, [map, L, projectId, coords, total, span, alignment.startChainage]);

  const counts = { photos: photos?.features.length ?? 0, observations: observations.filter((o) => o.fromChainage !== null).length };
  return (
    <>
      <MapView bounds={bounds} onReady={onReady} className="h-[32rem] w-full" label="Road map">
        <div className="absolute right-14 top-3 z-10">
          <button
            type="button"
            onClick={() => setPanel(!panel)}
            aria-expanded={panel}
            className="flex cursor-pointer items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[0.8125rem] font-medium text-slate-700 shadow-md ring-1 ring-black/5 hover:text-ink"
          >
            <Layers className="size-4" /> Layers
          </button>
          {panel && (
            <div className="absolute right-0 mt-2 w-56 space-y-1 rounded-xl bg-white p-2 text-[0.8125rem] shadow-lg ring-1 ring-black/5" role="group" aria-label="Map layers">
              {(
                [
                  ["progress", "Progress"],
                  ["photos", `Photos (${counts.photos})`],
                  ["observations", `AI observations (${counts.observations})`],
                  ["km", "km posts"],
                ] as [Overlay, string][]
              ).map(([k, text]) => (
                <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                  <input type="checkbox" className="size-4 accent-brand-600" checked={shown[k]} onChange={(e) => setShown((s) => ({ ...s, [k]: e.target.checked }))} />
                  {text}
                </label>
              ))}
            </div>
          )}
        </div>
        {readout && (
          <div
            className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-1 text-[0.8125rem] font-medium tabular-nums text-white shadow-lg"
            role="status"
            aria-label="Chainage"
          >
            {readout}
          </div>
        )}
      </MapView>
      {viewing && <PhotoViewer projectId={projectId} photos={viewing.list} index={viewing.index} onClose={() => setViewing(null)} />}
    </>
  );
}
