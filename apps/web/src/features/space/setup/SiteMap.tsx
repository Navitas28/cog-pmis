import type { SpacePolygon } from "@pmis/shared";
import type { GeoJSONSource, LngLatBoundsLike, Map as MapLibre } from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import MapView, { type Bounds } from "@/components/map/MapView";

/** The traced outlines on the map: a click moves the whole site there. */
export function SiteMap({ outlines, bounds, onMove }: { outlines: SpacePolygon[]; bounds: Bounds | null; onMove: (at: { lon: number; lat: number }) => void }) {
  const [map, setMap] = useState<MapLibre | null>(null);
  const move = useRef(onMove);
  useEffect(() => {
    move.current = onMove;
  }, [onMove]);
  const first = useRef(bounds);
  const onReady = useCallback((m: MapLibre) => {
    m.addSource("pmis-traced", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    m.addLayer({ id: "pmis-traced-fill", type: "fill", source: "pmis-traced", paint: { "fill-color": "#5b50e8", "fill-opacity": 0.35 } });
    m.addLayer({ id: "pmis-traced-line", type: "line", source: "pmis-traced", paint: { "line-color": "#5b50e8", "line-width": 2 } });
    const click = (e: { lngLat: { lng: number; lat: number } }) => move.current({ lon: e.lngLat.lng, lat: e.lngLat.lat });
    m.on("click", click);
    setMap(m);
    const b = first.current;
    if (b && b[0] !== b[2]) m.fitBounds(b as LngLatBoundsLike, { padding: 80, maxZoom: 18, duration: 0 });
    return () => {
      m.off("click", click);
    };
  }, []);
  useEffect(() => {
    (map?.getSource("pmis-traced") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: outlines.map((g) => ({ type: "Feature", properties: {}, geometry: g })) });
  }, [map, outlines]);
  return <MapView bounds={bounds} onReady={onReady} className="h-full" label="Where the site is" />;
}
