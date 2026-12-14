import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FeatureCollection, Geometry, Point, Polygon } from "geojson";
import { MapPin, MapPinned, Pentagon, Trash2 } from "lucide-react";
import type { GeoJSONSource, Map as MapLibre, MapMouseEvent } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { cornersOf, drawIssue, drawKeyEvent, drawnPolygon, drawReducer, EMPTY_DRAWING, PolygonDrawTool, ringOf } from "@/components/map/draw-polygon";
import { formatArea, type Pos, ringArea } from "@/components/map/geo";
import MapView, { type Bounds } from "@/components/map/MapView";
import { ObservationLegend } from "@/components/map/ObservationLegend";
import { addObservationLayers, bindObservations, observationFeatures, setObservations } from "@/components/map/observations";
import { addPhotoLayers, bindPhotoPins, PHOTO_COLOR, type PhotoPins, setPhotoPins } from "@/components/map/photos";
import { PhotoViewer, type ViewerPhoto } from "@/components/media/PhotoViewer";
import { useToast } from "@/components/overlay";
import { Button, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useLabels } from "@/lib/labels";
import type { ObservationRow } from "@/lib/types";
import { observationTone } from "@/features/observations/observed";

export interface SpatialInfo {
  site: Point | Polygon | null;
  alignment: { id: string; name: string; startChainage: number; endChainage: number; geometry: Geometry | null; lengthM: number | null } | null;
  bounds: Bounds | null;
}

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const SITE = "#5b50e8";
type Mode = "pin" | "boundary";

/**
 * A building project's site on the map: its boundary or pin, geotagged photos, and AI observations where their frames
 * were taken. Project managers set the location by dropping a pin, drawing the boundary corner by corner, or typing
 * coordinates.
 */
export default function SiteMap({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const spatial = useQuery({ queryKey: ["spatial", projectId], queryFn: () => api.get<SpatialInfo>(`/projects/${projectId}/spatial`) });
  const photos = useQuery({ queryKey: ["media-geo", projectId], queryFn: () => api.get<PhotoPins>(`/projects/${projectId}/media/geo`) });
  const observations = useQuery({ queryKey: ["observations", projectId, "open"], queryFn: () => api.get<ObservationRow[]>(`/projects/${projectId}/observations?status=open`) });
  const L = useLabels();
  const [map, setMap] = useState<MapLibre | null>(null);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<Mode>("boundary");
  const [pin, setPin] = useState<Pos | null>(null);
  const [drawing, dispatch] = useReducer(drawReducer, EMPTY_DRAWING);
  const [tool, setTool] = useState<PolygonDrawTool | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ list: ViewerPhoto[]; index: number } | null>(null);
  const photosRef = useRef(photos.data ?? null);
  const observationsRef = useRef(observations.data ?? []);
  useEffect(() => {
    photosRef.current = photos.data ?? null;
    observationsRef.current = observations.data ?? [];
  }, [photos.data, observations.data]);
  // A building site has no chainage: only observations with the position of their frame are drawn.
  const placed = useMemo(() => observationFeatures(observations.data ?? []), [observations.data]);

  const site = spatial.data?.site ?? null;
  const { corners, closed } = drawing;
  const issue = drawIssue(drawing);
  const draft: Point | Polygon | null = mode === "pin" ? (pin ? { type: "Point", coordinates: pin } : null) : drawnPolygon(drawing);

  const onReady = useCallback((m: MapLibre) => {
    m.addSource("pmis-site", { type: "geojson", data: EMPTY });
    m.addSource("pmis-draft", { type: "geojson", data: EMPTY });
    m.addLayer({ id: "pmis-site-fill", type: "fill", source: "pmis-site", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": SITE, "fill-opacity": 0.14 } });
    m.addLayer({ id: "pmis-site-line", type: "line", source: "pmis-site", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": SITE, "line-width": 2.5 } });
    m.addLayer({
      id: "pmis-site-pin",
      type: "circle",
      source: "pmis-site",
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 9, "circle-color": SITE, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 },
    });
    m.addLayer({
      id: "pmis-draft-point",
      type: "circle",
      source: "pmis-draft",
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 5, "circle-color": "#ffffff", "circle-stroke-color": "#d97706", "circle-stroke-width": 2.5 },
    });
    addPhotoLayers(m);
    addObservationLayers(m);
    setTool(new PolygonDrawTool(m, { id: "pmis-boundary", color: "#d97706", fill: "#f59e0b", onEvent: dispatch }));
    setMap(m);
  }, []);

  useEffect(() => {
    if (!map) return;
    (map.getSource("pmis-site") as GeoJSONSource).setData(site && !editing ? { type: "Feature", properties: {}, geometry: site } : EMPTY);
  }, [map, site, editing]);

  useEffect(() => {
    if (map) setPhotoPins(map, photos.data ?? null);
  }, [map, photos.data]);

  useEffect(() => {
    if (map) setObservations(map, placed);
  }, [map, placed]);

  useEffect(() => {
    if (!map) return;
    const unbindPhotos = bindPhotoPins(
      map,
      projectId,
      () => photosRef.current,
      (list, index) => setViewing({ list, index }),
    );
    const unbindObservations = bindObservations(map, projectId, () => observationsRef.current, L);
    return () => {
      unbindPhotos();
      unbindObservations();
    };
  }, [map, projectId, L]);

  // The pin while editing.
  useEffect(() => {
    if (!map) return;
    const shown = editing && mode === "pin" && pin;
    (map.getSource("pmis-draft") as GeoJSONSource).setData(shown ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: pin } } : EMPTY);
  }, [map, editing, mode, pin]);

  // The boundary while editing, drawn and edited by the shared polygon drawing.
  useEffect(() => {
    tool?.render(editing && mode === "boundary" ? drawing : EMPTY_DRAWING);
  }, [tool, editing, mode, drawing]);
  useEffect(() => {
    tool?.setEditing(editing && mode === "boundary");
  }, [tool, editing, mode]);
  useEffect(() => {
    if (!editing || mode !== "boundary") return;
    const onKey = (e: KeyboardEvent) => {
      const ev = drawKeyEvent(e);
      if (!ev) return;
      e.preventDefault();
      dispatch(ev);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, mode]);

  // A click places the pin.
  useEffect(() => {
    if (!map || !editing || mode !== "pin") return;
    const onClick = (e: MapMouseEvent) => setPin([round(e.lngLat.lng), round(e.lngLat.lat)]);
    map.doubleClickZoom.disable();
    map.getCanvas().style.cursor = "crosshair";
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
      map.getCanvas().style.cursor = "";
      setTimeout(() => map.doubleClickZoom.enable(), 0);
    };
  }, [map, editing, mode]);

  const startEditing = () => {
    setError(null);
    setTyped("");
    if (site?.type === "Polygon") {
      setMode("boundary");
      setPin(null);
      dispatch({ type: "reset", corners: cornersOf(site) });
    } else {
      setMode("pin");
      setPin(site?.type === "Point" ? (site.coordinates as Pos) : null);
      dispatch({ type: "reset" });
    }
    setEditing(true);
  };
  const switchMode = (m: Mode) => {
    setMode(m);
    setPin(null);
    dispatch({ type: "reset" });
  };
  const goTo = () => {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(typed);
    const lat = m ? Number(m[1]) : NaN;
    const lon = m ? Number(m[2]) : NaN;
    if (!m || Math.abs(lat) > 90 || Math.abs(lon) > 180) return setError("Type latitude and longitude, for example 12.9716, 77.5946");
    setError(null);
    map?.flyTo({ center: [lon, lat], zoom: 17, maxDuration: 1800 });
    if (mode === "pin") setPin([round(lon), round(lat)]);
  };

  const save = useMutation({
    mutationFn: (geometry: Point | Polygon | null) => api.put<SpatialInfo>(`/projects/${projectId}/spatial/site`, { geometry }),
    onSuccess: async (r) => {
      qc.setQueryData(["spatial", projectId], r);
      await Promise.all([qc.invalidateQueries({ queryKey: ["projects"] }), qc.invalidateQueries({ queryKey: ["portfolio"] })]);
      setEditing(false);
      toast("ok", r.site ? "Site location saved" : "Site location removed");
      if (r.bounds && map) {
        const b = r.bounds;
        if (b[0] === b[2]) map.flyTo({ center: [b[0], b[1]], zoom: 17 });
        else map.fitBounds(b, { padding: 48, maxZoom: 18 });
      }
    },
    onError: (e) => setError(e.message),
  });

  if (spatial.isLoading) return <PageLoading />;
  const area = mode === "boundary" && closed && corners.length >= 3 ? ringArea(ringOf(corners)) : null;

  return (
    <>
      <MapView bounds={spatial.data?.bounds ?? null} onReady={onReady} className="h-[26rem] w-full" label="Site map">
        {canEdit && !editing && (
          <div className="absolute right-14 top-3 z-10">
            <button
              type="button"
              onClick={startEditing}
              className="flex cursor-pointer items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[0.8125rem] font-medium text-slate-700 shadow-md ring-1 ring-black/5 hover:text-ink"
            >
              <MapPinned className="size-4" /> {site ? "Edit location" : "Set location"}
            </button>
          </div>
        )}
        {!site && !editing && (
          <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center">
            <div className="pointer-events-auto rounded-2xl bg-white/95 px-5 py-4 text-center shadow-lg ring-1 ring-black/5">
              <p className="font-medium">No site location yet</p>
              <p className="mt-1 text-[0.8125rem] text-muted">{canEdit ? "Drop a pin or draw the site boundary." : "A project manager can set it."}</p>
              {canEdit && (
                <Button size="sm" variant="primary" className="mt-3" onClick={startEditing}>
                  <MapPinned className="size-4" /> Set location
                </Button>
              )}
            </div>
          </div>
        )}
        {editing && (
          <div className="absolute inset-x-3 bottom-3 z-10 mx-auto max-w-2xl rounded-2xl bg-white/97 p-3 shadow-xl ring-1 ring-black/5" role="group" aria-label="Site location editor">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-full bg-slate-100 p-0.5" role="radiogroup" aria-label="Location kind">
                {(
                  [
                    ["pin", MapPin, "Pin"],
                    ["boundary", Pentagon, "Boundary"],
                  ] as const
                ).map(([k, Icon, text]) => (
                  <button
                    key={k}
                    role="radio"
                    aria-checked={mode === k}
                    onClick={() => switchMode(k)}
                    className={cn(
                      "flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[0.8125rem] font-medium",
                      mode === k ? "bg-white text-ink shadow-sm" : "text-slate-600 hover:text-ink",
                    )}
                  >
                    <Icon className="size-3.5" /> {text}
                  </button>
                ))}
              </div>
              <form
                className="flex min-w-0 flex-1 items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  goTo();
                }}
              >
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="Latitude, longitude"
                  aria-label="Coordinates"
                  className="min-w-0 flex-1 rounded-full border border-line bg-white px-3 py-1 text-[0.8125rem] focus:border-brand-500 focus:outline-none"
                />
                <Button size="sm" type="submit">
                  Go
                </Button>
              </form>
            </div>
            <p className="mt-2 text-[0.8125rem] text-muted">
              {mode === "pin"
                ? pin
                  ? `Pin at ${pin[1].toFixed(6)}, ${pin[0].toFixed(6)}. Click elsewhere to move it.`
                  : "Click the map where the site is, usually the main gate."
                : closed
                  ? issue === "crosses_itself"
                    ? "The boundary crosses itself. Drag a corner to untangle it."
                    : `Boundary of ${corners.length} corners, ${formatArea(area ?? 0)}. Drag a corner to adjust it.`
                  : corners.length
                    ? `${corners.length} corner${corners.length > 1 ? "s" : ""}. Keep clicking; double-click or click the first corner to close the boundary.`
                    : "Click each corner of the site in turn; double-click to close."}
            </p>
            {error && <p className="mt-1 text-[0.8125rem] text-bad">{error}</p>}
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              {site && (
                <Button size="sm" variant="ghost" className="mr-auto text-bad" onClick={() => save.mutate(null)} loading={save.isPending && save.variables === null}>
                  <Trash2 className="size-4" /> Remove location
                </Button>
              )}
              {(mode === "pin" ? pin !== null : corners.length > 0) && (
                <Button size="sm" variant="ghost" onClick={() => switchMode(mode)}>
                  Start again
                </Button>
              )}
              <Button size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" disabled={!draft} loading={save.isPending && save.variables !== null} onClick={() => draft && save.mutate(draft)}>
                Save location
              </Button>
            </div>
          </div>
        )}
      </MapView>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.8125rem] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-sm border-2" style={{ borderColor: SITE, background: `${SITE}24` }} /> Site
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-full border-2 border-white shadow" style={{ background: PHOTO_COLOR }} /> Photo ({photos.data?.features.length ?? 0})
        </span>
        <ObservationLegend tones={(observations.data ?? []).filter((o) => o.position).map(observationTone)} />
      </div>
      {viewing && <PhotoViewer projectId={projectId} photos={viewing.list} index={viewing.index} onClose={() => setViewing(null)} />}
    </>
  );
}

const round = (n: number) => Math.round(n * 1e7) / 1e7;
