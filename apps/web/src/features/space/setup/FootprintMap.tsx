import type { FeatureCollection } from "geojson";
import { Pentagon, Satellite } from "lucide-react";
import type { GeoJSONSource, LngLatBoundsLike, Map as MapLibre } from "maplibre-gl";
import { type Dispatch, useCallback, useEffect, useRef, useState } from "react";
import { type DrawEvent, type DrawState, PolygonDrawTool } from "@/components/map/draw-polygon";
import { boundsOf } from "@/components/map/geo";
import MapView, { type Bounds } from "@/components/map/MapView";
import type { SpacePolygon } from "@pmis/shared";

const BRAND = "#5b50e8";
const SITE = "#475569";
/** The other columns' footprints: slate on a white casing, so they read on the street map and on the satellite photo. */
const OTHERS = "#334155";
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/**
 * The map of the footprint step: the site boundary and the other columns' footprints for context, and the footprint
 * being drawn with the shared polygon drawing. Opens on the footprint, else the site, else the project.
 */
export function FootprintMap({
  drawing,
  dispatch,
  site,
  others,
  bounds,
  siteLabel,
  footprintLabel,
  othersLabel,
}: {
  drawing: DrawState;
  dispatch: Dispatch<DrawEvent>;
  site: SpacePolygon | null;
  /** Footprints of the other columns, for context. */
  others: SpacePolygon[];
  bounds: Bounds | null;
  siteLabel: string;
  footprintLabel: string;
  /** Legend of the other columns' footprints, such as "Other towers". */
  othersLabel: string;
}) {
  const [map, setMap] = useState<MapLibre | null>(null);
  const [tool, setTool] = useState<PolygonDrawTool | null>(null);
  // The map is created once; later bounds do not move it.
  const firstBounds = useRef(bounds);

  const onReady = useCallback(
    (m: MapLibre) => {
      m.addSource("pmis-setup-site", { type: "geojson", data: EMPTY });
      m.addSource("pmis-setup-others", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "pmis-setup-site-fill", type: "fill", source: "pmis-setup-site", paint: { "fill-color": SITE, "fill-opacity": 0.05 } });
      m.addLayer({ id: "pmis-setup-site-line", type: "line", source: "pmis-setup-site", paint: { "line-color": SITE, "line-width": 1.75, "line-dasharray": [3, 2], "line-opacity": 0.85 } });
      m.addLayer({ id: "pmis-setup-others-fill", type: "fill", source: "pmis-setup-others", paint: { "fill-color": "#94a3b8", "fill-opacity": 0.45 } });
      m.addLayer({ id: "pmis-setup-others-casing", type: "line", source: "pmis-setup-others", paint: { "line-color": "#ffffff", "line-width": 4.5, "line-opacity": 0.9 } });
      m.addLayer({ id: "pmis-setup-others-line", type: "line", source: "pmis-setup-others", paint: { "line-color": OTHERS, "line-width": 1.75 } });
      const t = new PolygonDrawTool(m, { id: "pmis-footprint", color: BRAND, onEvent: dispatch });
      t.setEditing(true);
      setTool(t);
      setMap(m);
      // Closer than the map's own first view: a footprint is drawn at building scale.
      const b = firstBounds.current;
      if (b && b[0] !== b[2]) m.fitBounds(b as LngLatBoundsLike, { padding: 64, maxZoom: 19, duration: 0 });
      return () => t.remove();
    },
    [dispatch],
  );

  useEffect(() => {
    if (!map) return;
    (map.getSource("pmis-setup-site") as GeoJSONSource | undefined)?.setData(site ? { type: "Feature", properties: {}, geometry: site } : EMPTY);
    (map.getSource("pmis-setup-others") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: others.map((g) => ({ type: "Feature", properties: {}, geometry: g })),
    });
  }, [map, site, others]);

  useEffect(() => {
    tool?.render(drawing);
  }, [tool, drawing]);

  return (
    <MapView bounds={bounds} onReady={onReady} className="h-full min-h-[22rem] w-full rounded-none border-0" label={`${footprintLabel} map`}>
      <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-white/95 px-3 py-1.5 text-[0.75rem] text-slate-600 shadow-md ring-1 ring-black/5 backdrop-blur">
        {site && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: SITE }} /> {siteLabel}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Pentagon className="size-3.5" style={{ color: BRAND }} /> {footprintLabel}
        </span>
        {others.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-[3px] bg-slate-400/45" style={{ boxShadow: `inset 0 0 0 1.5px ${OTHERS}` }} /> {othersLabel}
          </span>
        )}
        <span className="hidden items-center gap-1.5 xl:inline-flex">
          <Satellite className="size-3.5 text-muted" /> Satellite helps trace the roof
        </span>
      </div>
    </MapView>
  );
}

/** Bounds to open the footprint map on: the footprint, else the site, else the project's. */
export function footprintBounds(footprint: SpacePolygon | null, site: SpacePolygon | null, fallback: Bounds | null): Bounds | null {
  return (boundsOf(footprint?.coordinates) ?? boundsOf(site?.coordinates) ?? fallback) as Bounds | null;
}
