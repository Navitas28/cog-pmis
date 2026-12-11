import type { FeatureCollection, Geometry } from "geojson";
import { type GeoJSONSource, type Map as MapLibre, type MapLayerMouseEvent, Popup } from "maplibre-gl";
import type { ViewerPhoto } from "@/components/media/PhotoViewer";
import { formatDate } from "@/lib/format";
import { mediaUrl } from "@/lib/uploads";
import { esc } from "./geo";

/** Properties of a geotagged photo from GET /projects/:id/media/geo. */
export type PhotoPin = ViewerPhoto & { workDate: string | null; items: string | null; locations: string | null };
export type PhotoPins = FeatureCollection<Geometry, PhotoPin>;

export const PHOTO_COLOR = "#0d9488";
const SOURCE = "pmis-photos";
export const PHOTO_LAYERS = ["pmis-photo-cluster", "pmis-photo-count", "pmis-photo"];

/** Clustered photo pins: a count bubble where photos crowd, a dot per photo when zoomed in. */
export function addPhotoLayers(map: MapLibre) {
  map.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: 44, clusterMaxZoom: 17 });
  map.addLayer({
    id: "pmis-photo-cluster",
    type: "circle",
    source: SOURCE,
    filter: ["has", "point_count"],
    paint: { "circle-color": PHOTO_COLOR, "circle-radius": ["step", ["get", "point_count"], 13, 10, 16, 50, 20], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
  });
  map.addLayer({
    id: "pmis-photo-count",
    type: "symbol",
    source: SOURCE,
    filter: ["has", "point_count"],
    layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true },
    paint: { "text-color": "#ffffff" },
  });
  map.addLayer({
    id: "pmis-photo",
    type: "circle",
    source: SOURCE,
    filter: ["!", ["has", "point_count"]],
    paint: { "circle-color": PHOTO_COLOR, "circle-radius": 7, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
  });
}

export function setPhotoPins(map: MapLibre, pins: PhotoPins | null) {
  (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(pins ?? { type: "FeatureCollection", features: [] });
}

/**
 * A click on a photo opens a popup with its thumbnail; a click on the thumbnail opens the viewer over every photo on
 * the map. A click on a cluster zooms in until it splits. Returns the function that unbinds the handlers.
 */
export function bindPhotoPins(map: MapLibre, projectId: string, pins: () => PhotoPins | null, open: (list: ViewerPhoto[], index: number) => void) {
  const onPhoto = (e: MapLayerMouseEvent) => {
    const id = e.features?.[0]?.properties?.id as string | undefined;
    const all = (pins()?.features ?? []).map((f) => toViewer(f.properties));
    const p = all.find((x) => x.id === id);
    if (!p) return;
    const meta = [p.locations, p.takenAt ? formatDate(p.takenAt) : null, p.author].filter(Boolean).join(" · ");
    const pop = new Popup({ maxWidth: "260px" })
      .setLngLat(e.lngLat)
      .setHTML(
        `<img class="pmis-popup-photo" src="${esc(mediaUrl(projectId, p.id, "thumb"))}" alt="${esc(p.fileName)}" data-open="1"/><div class="pmis-popup-title">${esc(p.items ?? p.fileName)}</div><div class="pmis-popup-muted">${esc(meta)}</div><button class="pmis-popup-link" data-open="1">Open photo</button>`,
      )
      .addTo(map);
    for (const el of pop.getElement().querySelectorAll("[data-open]")) {
      el.addEventListener("click", () => {
        open(all, all.indexOf(p));
        pop.remove();
      });
    }
  };
  const onCluster = (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    const id = f?.properties?.cluster_id as number | undefined;
    const g = f?.geometry;
    if (id === undefined || g?.type !== "Point") return;
    void (map.getSource(SOURCE) as GeoJSONSource).getClusterExpansionZoom(id).then((zoom) => map.easeTo({ center: g.coordinates as [number, number], zoom }));
  };
  const pointer = () => (map.getCanvas().style.cursor = "pointer");
  const unpointer = () => (map.getCanvas().style.cursor = "");
  map.on("click", "pmis-photo", onPhoto);
  map.on("click", "pmis-photo-cluster", onCluster);
  for (const id of ["pmis-photo", "pmis-photo-cluster"]) {
    map.on("mouseenter", id, pointer);
    map.on("mouseleave", id, unpointer);
  }
  return () => {
    map.off("click", "pmis-photo", onPhoto);
    map.off("click", "pmis-photo-cluster", onCluster);
    for (const id of ["pmis-photo", "pmis-photo-cluster"]) {
      map.off("mouseenter", id, pointer);
      map.off("mouseleave", id, unpointer);
    }
  };
}

function toViewer(p: PhotoPin): PhotoPin {
  return { ...p, caption: [p.items, p.locations].filter(Boolean).join(", ") || null };
}
