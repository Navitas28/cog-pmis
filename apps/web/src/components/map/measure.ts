import type { GeoJSONSource, Map as MapLibre, MapMouseEvent } from "maplibre-gl";
import { formatArea, formatLength, lineLength, type Pos, ringArea } from "./geo";

export type MeasureMode = "distance" | "area";
export interface MeasureState {
  mode: MeasureMode | null;
  /** Finished points plus the one under the cursor while drawing. */
  points: number;
  drawing: boolean;
  result: string | null;
}

const SOURCE = "pmis-measure";
const COLOR = "#e0464b";

/**
 * Distance and area measuring: click to add points, double-click or Enter to finish, Escape to stop.
 * Lengths and areas are geodesic, so they are right at any latitude.
 */
export class MeasureTool {
  private mode: MeasureMode | null = null;
  private points: Pos[] = [];
  private hover: Pos | null = null;
  private drawing = false;

  constructor(
    private readonly map: MapLibre,
    private readonly onChange: (s: MeasureState) => void,
  ) {}

  start(mode: MeasureMode) {
    this.stop();
    this.mode = mode;
    this.points = [];
    this.drawing = true;
    this.ensureLayers();
    this.map.doubleClickZoom.disable();
    this.map.getCanvas().style.cursor = "crosshair";
    this.map.on("click", this.onClick);
    this.map.on("dblclick", this.onDblClick);
    this.map.on("mousemove", this.onMove);
    window.addEventListener("keydown", this.onKey);
    this.render();
  }

  /** Stops measuring and removes the drawing. */
  stop() {
    this.unbind();
    this.mode = null;
    this.points = [];
    this.hover = null;
    this.drawing = false;
    this.render();
  }

  private finish() {
    this.unbind();
    this.drawing = false;
    this.hover = null;
    this.render();
  }

  private unbind() {
    this.map.off("click", this.onClick);
    this.map.off("dblclick", this.onDblClick);
    this.map.off("mousemove", this.onMove);
    window.removeEventListener("keydown", this.onKey);
    // Re-enabled on the next frame, so the finishing double-click does not zoom.
    setTimeout(() => this.map.doubleClickZoom.enable(), 0);
    this.map.getCanvas().style.cursor = "";
  }

  private onClick = (e: MapMouseEvent) => {
    const p: Pos = [e.lngLat.lng, e.lngLat.lat];
    const last = this.points[this.points.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) this.points.push(p);
    this.render();
  };

  private onDblClick = (e: MapMouseEvent) => {
    e.preventDefault();
    this.finish();
  };

  private onMove = (e: MapMouseEvent) => {
    this.hover = [e.lngLat.lng, e.lngLat.lat];
    this.render();
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") this.stop();
    else if (e.key === "Enter") this.finish();
    else if (e.key === "Backspace" && this.points.length) {
      this.points.pop();
      this.render();
    }
  };

  private ensureLayers() {
    if (this.map.getSource(SOURCE)) return;
    this.map.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    this.map.addLayer({ id: "pmis-measure-fill", type: "fill", source: SOURCE, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": COLOR, "fill-opacity": 0.12 } });
    this.map.addLayer({
      id: "pmis-measure-line",
      type: "line",
      source: SOURCE,
      filter: ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]],
      paint: { "line-color": COLOR, "line-width": 2.5, "line-dasharray": [2, 1.5] },
    });
    this.map.addLayer({
      id: "pmis-measure-point",
      type: "circle",
      source: SOURCE,
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 4.5, "circle-color": "#ffffff", "circle-stroke-color": COLOR, "circle-stroke-width": 2 },
    });
  }

  private render() {
    const pts = this.hover && this.drawing ? [...this.points, this.hover] : this.points;
    const features: GeoJSON.Feature[] = this.points.map((p) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p } }));
    let result: string | null = null;
    if (this.mode === "area" && pts.length >= 3) {
      const ring = [...pts, pts[0]!];
      features.unshift({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } });
      result = `${formatArea(ringArea(ring))}, perimeter ${formatLength(lineLength(ring))}`;
    } else if (pts.length >= 2) {
      features.unshift({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts } });
      result = formatLength(lineLength(pts));
    }
    (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
    this.onChange({ mode: this.mode, points: pts.length, drawing: this.drawing, result });
  }
}
