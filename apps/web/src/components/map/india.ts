import type { Map as MapLibre } from "maplibre-gl";
import type { BasemapKey } from "./basemaps";
import { firstLabelLayer } from "./basemaps";

/**
 * India's international boundary as published by the Survey of India (via DataMeet), drawn instead of OpenStreetMap's
 * borders (see basemaps.ts). The file is static, served from /geo, and cached by the browser.
 */
export function addIndiaBoundary(map: MapLibre, basemap: BasemapKey) {
  if (map.getSource("pmis-india")) return;
  map.addSource("pmis-india", {
    type: "geojson",
    data: "/geo/india-boundary.geojson",
    attribution: "Boundary: Survey of India, DataMeet",
  });
  map.addLayer(
    {
      id: "pmis-india-line",
      type: "line",
      source: "pmis-india",
      filter: ["==", ["get", "layer"], "boundary-line"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#8a8fa3", "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.8, 6, 1.4, 10, 2.2], "line-opacity": 0.9 },
    },
    firstLabelLayer(map.getStyle()),
  );
  styleIndiaBoundary(map, basemap);
}

/** Border colour per base map: grey on maps, white over imagery. */
export function styleIndiaBoundary(map: MapLibre, basemap: BasemapKey) {
  if (!map.getLayer("pmis-india-line")) return;
  map.setPaintProperty("pmis-india-line", "line-color", basemap === "satellite" ? "#ffffff" : "#8a8fa3");
  map.setPaintProperty("pmis-india-line", "line-opacity", basemap === "satellite" ? 0.75 : 0.9);
}
