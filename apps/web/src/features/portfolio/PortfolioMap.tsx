import type { ProjectHealth } from "@pmis/shared";
import { useNavigate } from "@tanstack/react-router";
import type { FeatureCollection, Point } from "geojson";
import { type GeoJSONSource, type Map as MapLibre, type MapLayerMouseEvent, Popup } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { esc } from "@/components/map/geo";
import MapView, { type Bounds } from "@/components/map/MapView";
import { useLabels } from "@/lib/labels";
import type { HomeProject } from "@/lib/types";
import { healthStep } from "./project-health";

// Legend order. The two states without a status are both neutral greys, the darker for a plan that has no value yet.
export const HEALTH_COLOR: Record<ProjectHealth, string> = { on_track: "#15803d", delayed: "#d97706", critical: "#c0362c", no_value: "#64748b", no_plan: "#a7b1c2" };
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/**
 * Every project with a location as a pin coloured by its status (domain model 19, director home). Crowded pins merge
 * into a count, coloured by the worst status inside it. Clicking a pin shows progress and opens the project.
 */
export default function PortfolioMap({ projects }: { projects: HomeProject[] }) {
  const L = useLabels();
  const navigate = useNavigate();
  const [map, setMap] = useState<MapLibre | null>(null);
  const placed = useMemo(() => projects.filter((p) => p.position), [projects]);

  const bounds = useMemo((): Bounds | null => {
    if (!placed.length) return null;
    const xs = placed.map((p) => p.position![0]);
    const ys = placed.map((p) => p.position![1]);
    const b: Bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    // A single project: show its surroundings rather than street level.
    return b[0] === b[2] && b[1] === b[3] ? [b[0] - 0.08, b[1] - 0.06, b[2] + 0.08, b[3] + 0.06] : b;
  }, [placed]);

  const onReady = useCallback((m: MapLibre) => {
    m.addSource("pmis-projects", {
      type: "geojson",
      data: EMPTY,
      cluster: true,
      clusterRadius: 48,
      clusterMaxZoom: 11,
      // A cluster takes the worst status inside it.
      clusterProperties: { rank: ["max", ["get", "rank"]] },
    });
    const byRank = ["match", ["get", "rank"], 4, HEALTH_COLOR.critical, 3, HEALTH_COLOR.delayed, 2, HEALTH_COLOR.on_track, 1, HEALTH_COLOR.no_value, HEALTH_COLOR.no_plan];
    m.addLayer({
      id: "pmis-project-halo",
      type: "circle",
      source: "pmis-projects",
      filter: ["!", ["has", "point_count"]],
      paint: { "circle-radius": 16, "circle-color": byRank as never, "circle-opacity": 0.18 },
    });
    m.addLayer({
      id: "pmis-project",
      type: "circle",
      source: "pmis-projects",
      filter: ["!", ["has", "point_count"]],
      paint: { "circle-radius": 8, "circle-color": byRank as never, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
    });
    m.addLayer({
      id: "pmis-project-name",
      type: "symbol",
      source: "pmis-projects",
      filter: ["!", ["has", "point_count"]],
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-offset": [0, 1.4], "text-anchor": "top", "text-max-width": 12 },
      paint: { "text-color": "#1f2430", "text-halo-color": "#ffffff", "text-halo-width": 1.8 },
    });
    m.addLayer({
      id: "pmis-project-cluster",
      type: "circle",
      source: "pmis-projects",
      filter: ["has", "point_count"],
      paint: { "circle-radius": ["step", ["get", "point_count"], 15, 5, 19, 20, 24], "circle-color": byRank as never, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 },
    });
    m.addLayer({
      id: "pmis-project-count",
      type: "symbol",
      source: "pmis-projects",
      filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-allow-overlap": true },
      paint: { "text-color": "#ffffff" },
    });
    setMap(m);
  }, []);

  useEffect(() => {
    if (!map) return;
    const rank: Record<ProjectHealth, number> = { no_plan: 0, no_value: 1, on_track: 2, delayed: 3, critical: 4 };
    const data: FeatureCollection<Point> = {
      type: "FeatureCollection",
      features: placed.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: p.position! }, properties: { id: p.id, name: p.name, rank: rank[p.health] } })),
    };
    (map.getSource("pmis-projects") as GeoJSONSource).setData(data);
  }, [map, placed]);

  useEffect(() => {
    if (!map) return;
    const byId = new Map(projects.map((p) => [p.id, p]));
    const onPin = (e: MapLayerMouseEvent) => {
      const p = byId.get(String(e.features?.[0]?.properties?.id));
      if (!p) return;
      const planned = p.plannedPercent !== null ? `, planned ${p.plannedPercent.toFixed(1)}%` : p.health === "no_plan" ? ", no plan yet" : "";
      const step = healthStep(p, L);
      const pop = new Popup({ maxWidth: "260px", offset: 12 })
        .setLngLat(p.position!)
        .setHTML(
          `<div class="pmis-popup-title">${esc(p.name)}</div><div class="pmis-popup-muted">${esc(p.code)} · ${esc(L(p.vertical))}${p.city ? ` · ${esc(p.city)}` : ""}</div><div style="margin:4px 0"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${HEALTH_COLOR[p.health]};margin-right:6px"></span>${esc(L(p.health))} · <b>${p.progressPercent.toFixed(1)}%</b> done${esc(planned)}</div>${step ? `<div class="pmis-popup-muted" style="margin-bottom:4px">${esc(step)}</div>` : ""}<button class="pmis-popup-link" data-open="1">Open project</button>`,
        )
        .addTo(map);
      pop
        .getElement()
        .querySelector("[data-open]")
        ?.addEventListener("click", () => void navigate({ to: "/projects/$projectId", params: { projectId: p.id } }));
    };
    const onCluster = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const id = f?.properties?.cluster_id as number | undefined;
      const g = f?.geometry;
      if (id === undefined || g?.type !== "Point") return;
      void (map.getSource("pmis-projects") as GeoJSONSource).getClusterExpansionZoom(id).then((zoom) => map.easeTo({ center: g.coordinates as [number, number], zoom }));
    };
    const pointer = () => (map.getCanvas().style.cursor = "pointer");
    const unpointer = () => (map.getCanvas().style.cursor = "");
    map.on("click", "pmis-project", onPin);
    map.on("click", "pmis-project-cluster", onCluster);
    for (const id of ["pmis-project", "pmis-project-cluster"]) {
      map.on("mouseenter", id, pointer);
      map.on("mouseleave", id, unpointer);
    }
    return () => {
      map.off("click", "pmis-project", onPin);
      map.off("click", "pmis-project-cluster", onCluster);
      for (const id of ["pmis-project", "pmis-project-cluster"]) {
        map.off("mouseenter", id, pointer);
        map.off("mouseleave", id, unpointer);
      }
    };
  }, [map, projects, L, navigate]);

  const missing = projects.length - placed.length;
  return (
    <>
      <MapView bounds={bounds} onReady={onReady} className="h-[24rem] w-full" label="Portfolio map" />
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.8125rem] text-muted">
        {(Object.keys(HEALTH_COLOR) as ProjectHealth[]).map((h) => (
          <span key={h} className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-full border-2 border-white shadow" style={{ background: HEALTH_COLOR[h] }} /> {L(h)}
          </span>
        ))}
        {missing > 0 && <span className="ml-auto">{missing} without a location</span>}
      </div>
    </>
  );
}
