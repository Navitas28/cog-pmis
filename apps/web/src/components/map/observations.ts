import { formatChainage } from "@pmis/shared";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { type GeoJSONSource, type Map as MapLibre, type MapLayerMouseEvent, Popup } from "maplibre-gl";
import { formatDate, formatPercent } from "@/lib/format";
import type { useLabels } from "@/lib/labels";
import { observationTone, observedWork, rangeEffect } from "@/features/observations/observed";
import type { ObservationRow } from "@/lib/types";
import { esc } from "./geo";

/** The AI colour of the app theme (--color-ai). */
export const AI_COLOR = "#7a3ec8";
/** Out of date: overtaken by later site progress or a newer observation. */
export const STALE_COLOR = "#94a3b8";
const SOURCE = "pmis-obs";
export const OBSERVATION_LAYERS = ["pmis-obs-line", "pmis-obs-pin", "pmis-obs-text"];
/** The pin and its text are one marker: only the pin takes clicks, or a click on the text would open a second popup. */
const CLICKABLE = ["pmis-obs-line", "pmis-obs-pin"];

const byTone = (shown: string, review: string, stale: string) => ["match", ["get", "tone"], "stale", stale, "review", review, shown] as never;
const byZoom = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b] as unknown as number;

/**
 * Photon observations on a map (domain model 18, observation overlay): a pin with "AI" where the frame was taken,
 * or a dashed line along the observed stretch of a road when there is no position. Road maps pass `lineOffset` to
 * draw the line beside the carriageway.
 */
export function addObservationLayers(map: MapLibre, opts: { lineOffset?: number } = {}) {
  map.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "pmis-obs-line",
    type: "line",
    source: SOURCE,
    filter: ["==", ["geometry-type"], "LineString"],
    paint: { "line-color": byTone(AI_COLOR, AI_COLOR, STALE_COLOR), "line-width": byZoom(2.5, 4), "line-dasharray": [1.5, 1.2], "line-offset": opts.lineOffset ?? 0 },
  });
  map.addLayer({
    id: "pmis-obs-pin",
    type: "circle",
    source: SOURCE,
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": 10,
      "circle-color": byTone(AI_COLOR, "#ffffff", STALE_COLOR),
      "circle-stroke-color": byTone("#ffffff", AI_COLOR, "#ffffff"),
      "circle-stroke-width": 2,
      "circle-pitch-alignment": "map",
    },
  });
  map.addLayer({
    id: "pmis-obs-text",
    type: "symbol",
    source: SOURCE,
    filter: ["==", ["geometry-type"], "Point"],
    layout: { "text-field": "AI", "text-font": ["Noto Sans Bold"], "text-size": 9.5, "text-allow-overlap": true, "text-letter-spacing": 0.02, "text-padding": 7 },
    // Placed before other labels, the "AI" text (padded to the pin's size) keeps km posts and place names off the pin.
    paint: { "text-color": byTone("#ffffff", AI_COLOR, "#ffffff") },
  });
}

/**
 * Observations as map features: at the GPS position of the frame when Photon sent one, else wherever `fallback`
 * places them (the road map uses the chainage range). Observations with neither are left out.
 */
export function observationFeatures(rows: ObservationRow[], fallback?: (o: ObservationRow) => Geometry | null): Feature[] {
  const out: Feature[] = [];
  for (const o of rows) {
    const geometry: Geometry | null = o.position ? { type: "Point", coordinates: [o.position.lng, o.position.lat] } : (fallback?.(o) ?? null);
    if (geometry) out.push({ type: "Feature", properties: { id: o.id, tone: observationTone(o) }, geometry });
  }
  return out;
}

export function setObservations(map: MapLibre, features: Feature[]) {
  (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features } satisfies FeatureCollection);
}

/** A click on an observation opens a popup with the AI and site figures and a link to the review queue. */
export function bindObservations(map: MapLibre, projectId: string, rows: () => ObservationRow[], L: ReturnType<typeof useLabels>) {
  const onClick = (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    const id = f?.properties?.id as string | undefined;
    const o = rows().find((x) => x.id === id);
    if (!o) return;
    const tone = observationTone(o);
    const status = tone === "stale" ? "Out of date" : o.status !== "shown" ? "Waiting for review" : o.allocationId !== null && !o.percentOfRange ? "Shown as estimate" : "High confidence";
    const where = [o.locationName, o.layer ? L(o.layer) : null, formatDate(o.capturedAt)].filter(Boolean).join(" · ");
    // Over a range the AI says the stretch is done or not done, and the site figure is its coverage of the stretch.
    const effect = rangeEffect(o);
    const ai = effect ? `AI sees it <b>${effect.action === "add" ? "done" : "not done"}</b>` : `AI <b>${formatPercent(o.estimatedPercent)}</b>`;
    const site = o.reportedPercent === null ? null : `site ${formatPercent(o.reportedPercent)}${effect ? " covered" : ""}`;
    const figures = [ai, site, `confidence ${Math.round(o.confidence * 100)}%`]
      .filter(Boolean)
      .join(" · ");
    const placed = o.position
      ? `Placed by GPS${o.position.accuracyM !== null ? ` ± ${Math.round(o.position.accuracyM)} m` : ""}`
      : o.fromChainage !== null && o.toChainage !== null
        ? `${L("chainage")} ${formatChainage(Number(o.fromChainage))} to ${formatChainage(Number(o.toChainage))}`
        : null;
    // A pin's popup points at the pin, clear of it; a stretch's at the click.
    const pin = f?.geometry.type === "Point" ? (f.geometry.coordinates as [number, number]) : null;
    new Popup({ closeButton: true, maxWidth: "280px", offset: pin ? 13 : 0 })
      .setLngLat(pin ?? e.lngLat)
      .setHTML(
        `<div class="pmis-popup-title">AI: ${esc(observedWork(o))}</div><div class="pmis-popup-muted">${esc(where)}</div><div>${figures}</div>` +
          `<div class="pmis-popup-muted">${esc([status, placed].filter(Boolean).join(" · "))}</div>` +
          `<a class="pmis-popup-link" href="/projects/${esc(projectId)}/observations">Review AI observations</a>`,
      )
      .addTo(map);
  };
  const pointer = () => (map.getCanvas().style.cursor = "pointer");
  const unpointer = () => (map.getCanvas().style.cursor = "");
  for (const id of CLICKABLE) {
    map.on("click", id, onClick);
    map.on("mouseenter", id, pointer);
    map.on("mouseleave", id, unpointer);
  }
  return () => {
    for (const id of CLICKABLE) {
      map.off("click", id, onClick);
      map.off("mouseenter", id, pointer);
      map.off("mouseleave", id, unpointer);
    }
  };
}
