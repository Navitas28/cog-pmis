import type { Feature, Polygon } from "geojson";
import type { GeoJSONSource, Map as MapLibre, MapMouseEvent, MapTouchEvent } from "maplibre-gl";
import type { Pos } from "./geo";

/**
 * Drawing a polygon on a map (the site boundary, a building footprint): clicks add corners, a double-click or a click
 * on the first corner closes it, undo takes the last corner off, corners move by dragging and a dragged edge midpoint
 * becomes a new corner. The state is pure, so SiteMap and BuildingSetup share it and it is tested without a map; the
 * PolygonDrawTool below draws it on a MapLibre map and turns pointer input into events.
 */
export interface DrawState {
  /** Corners in drawing order, the ring not repeated at the end. */
  corners: Pos[];
  closed: boolean;
}

export type DrawEvent =
  /** A click at a position. `hit` is the corner it lands on (within a few pixels), if any. */
  | { type: "click"; at: Pos; hit?: number }
  | { type: "close" }
  | { type: "undo" }
  | { type: "move"; index: number; to: Pos }
  /** A new corner between corner `after` and the next (the midpoint handle of that edge, dragged). */
  | { type: "insert"; after: number; at: Pos }
  /** Starts again, empty, or with an existing ring (closed when it has 3 corners or more). */
  | { type: "reset"; corners?: Pos[] };

/** The most corners a drawn polygon may have: a footprint ring holds at most 501 positions (space.ts). */
export const MAX_CORNERS = 500;

export const EMPTY_DRAWING: DrawState = { corners: [], closed: false };

/** The drawing after an event. */
export function drawReducer(state: DrawState, event: DrawEvent): DrawState {
  switch (event.type) {
    case "click":
      if (state.closed) return state;
      if (event.hit === 0 && state.corners.length >= 3) return { ...state, closed: true };
      if (event.hit !== undefined || state.corners.length >= MAX_CORNERS) return state;
      return { ...state, corners: [...state.corners, event.at] };
    case "close":
      return state.corners.length >= 3 && !state.closed ? { ...state, closed: true } : state;
    case "undo":
      if (state.closed) return { ...state, closed: false };
      return state.corners.length ? { ...state, corners: state.corners.slice(0, -1) } : state;
    case "move":
      if (!state.corners[event.index]) return state;
      return { ...state, corners: state.corners.map((c, i) => (i === event.index ? event.to : c)) };
    case "insert":
      if (event.after < 0 || event.after >= state.corners.length || state.corners.length >= MAX_CORNERS) return state;
      return { ...state, corners: [...state.corners.slice(0, event.after + 1), event.at, ...state.corners.slice(event.after + 1)] };
    case "reset":
      return event.corners?.length ? { corners: event.corners.slice(0, MAX_CORNERS), closed: event.corners.length >= 3 } : EMPTY_DRAWING;
  }
}

/** What keeps a drawing from being a polygon: too few corners, not closed yet, or edges that cross. Null when it is one. */
export type DrawIssue = "too_few" | "open" | "crosses_itself";

export function drawIssue(state: DrawState): DrawIssue | null {
  if (state.corners.length < 3) return "too_few";
  if (!state.closed) return "open";
  return crossesItself(state.corners) ? "crosses_itself" : null;
}

/** The closed polygon (ring ending where it starts), or null while it is not a valid closed ring. */
export function drawnPolygon(state: DrawState): Polygon | null {
  return drawIssue(state) ? null : { type: "Polygon", coordinates: [ringOf(state.corners)] };
}

/** The corners as a closed ring. */
export const ringOf = (corners: Pos[]): Pos[] => (corners.length ? [...corners, corners[0]!] : []);

/** The corners of a polygon's outer ring, without the closing repeat: what `reset` takes to edit an existing polygon. */
export const cornersOf = (polygon: { coordinates: number[][][] }): Pos[] => (polygon.coordinates[0] ?? []).slice(0, -1).map((p) => [p[0]!, p[1]!]);

/** Whether any two edges of the ring through the corners meet, other than neighbours at their shared corner. */
export function crossesItself(corners: Pos[]): boolean {
  const n = corners.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // the closing edge shares corner 0 with the first edge
      if (segmentsMeet(a, b, corners[j]!, corners[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

const orient = (a: Pos, b: Pos, c: Pos) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const within = (a: Pos, b: Pos, p: Pos) => Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

function segmentsMeet(a: Pos, b: Pos, c: Pos, d: Pos): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && within(a, b, c)) || (o2 === 0 && within(a, b, d)) || (o3 === 0 && within(c, d, a)) || (o4 === 0 && within(c, d, b));
}

/**
 * The drawing event of a key press, for screens that let the keyboard drive the drawing: Backspace, Delete or Ctrl/Cmd+Z
 * undo, Enter closes. Null for any other key, and for keys meant for a focused control (a field, a button, a link).
 */
export function drawKeyEvent(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "target">): DrawEvent | null {
  const t = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(t.tagName ?? ""))) return null;
  if (e.key === "Backspace" || e.key === "Delete" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")) return { type: "undo" };
  if (e.key === "Enter") return { type: "close" };
  return null;
}

// ---------- MapLibre adapter ----------

export interface DrawStyle {
  /** Outline and handles. */
  color: string;
  /** Fill of the closed polygon; the outline colour when left out. */
  fill?: string;
  /** Outline and fill when the ring crosses itself. */
  invalidColor?: string;
}

export interface PolygonDrawToolOptions extends DrawStyle {
  /** Prefix of the source and layer ids; must start with `pmis-` so the drawing survives a base map change. */
  id: string;
  /** Called with each event the pointer makes; the owner runs it through drawReducer and calls render with the result. */
  onEvent: (e: DrawEvent) => void;
}

/** Pixels around a corner that count as clicking or grabbing it. */
const HIT_PX = 8;
/** Positions are kept to 7 decimals (about 1 cm), as the API stores them. */
const round = (n: number) => Math.round(n * 1e7) / 1e7;
const EMPTY = { type: "FeatureCollection" as const, features: [] };

/**
 * Draws a DrawState on a map: the closed polygon (fill and outline) or the open path, a guide from the last corner to
 * the cursor and back to the first, corner handles (the first one larger once a click on it closes the ring) and, on a
 * closed ring, edge midpoint handles. While editing, pointer input becomes DrawEvents: click, double-click, and drags of
 * corners and midpoints, by mouse or touch.
 */
export class PolygonDrawTool {
  private state: DrawState = EMPTY_DRAWING;
  private editing = false;
  private hover: Pos | null = null;
  /** The handle held: a corner by index, or an edge midpoint (`mid`, the corner before it) that becomes a corner once dragged. */
  private drag: { index: number; mid: boolean; moved: boolean; x: number; y: number } | null = null;
  private suppressClick = false;
  private removed = false;
  private readonly src: string;

  constructor(
    private readonly map: MapLibre,
    private readonly opts: PolygonDrawToolOptions,
  ) {
    if (!opts.id.startsWith("pmis-")) throw new Error("Drawing ids must start with pmis-");
    this.src = opts.id;
    const bad = opts.invalidColor ?? "#c0362c";
    const tone = ["case", ["get", "invalid"], bad, opts.color] as unknown as string;
    map.addSource(this.src, { type: "geojson", data: EMPTY });
    map.addLayer({
      id: `${this.src}-fill`,
      type: "fill",
      source: this.src,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": ["case", ["get", "invalid"], bad, opts.fill ?? opts.color] as unknown as string, "fill-opacity": 0.2 },
    });
    map.addLayer({
      id: `${this.src}-guide`,
      type: "line",
      source: this.src,
      filter: ["==", ["get", "kind"], "guide"],
      paint: { "line-color": opts.color, "line-width": 1.5, "line-opacity": 0.7, "line-dasharray": [1.5, 1.5] },
    });
    map.addLayer({
      id: `${this.src}-line`,
      type: "line",
      source: this.src,
      filter: ["in", ["get", "kind"], ["literal", ["path", "ring"]]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": tone, "line-width": 2.5 },
    });
    map.addLayer({
      id: `${this.src}-mid`,
      type: "circle",
      source: this.src,
      filter: ["==", ["get", "kind"], "mid"],
      paint: { "circle-radius": 3.5, "circle-color": opts.color, "circle-opacity": 0.55, "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5 },
    });
    map.addLayer({
      id: `${this.src}-corner`,
      type: "circle",
      source: this.src,
      filter: ["==", ["get", "kind"], "corner"],
      paint: {
        "circle-radius": ["case", ["get", "closes"], 7.5, 5] as unknown as number,
        "circle-color": ["case", ["get", "closes"], opts.color, "#ffffff"] as unknown as string,
        "circle-stroke-color": ["case", ["get", "closes"], "#ffffff", opts.color] as unknown as string,
        "circle-stroke-width": 2.5,
      },
    });
  }

  /** Draws the state; call after every event. */
  render(state: DrawState) {
    this.state = state;
    this.paint();
  }

  /** Turns pointer input on or off. Off, the drawing stays on the map without handles. */
  setEditing(on: boolean) {
    if (on === this.editing) return;
    this.editing = on;
    const m = this.map;
    if (on) {
      m.doubleClickZoom.disable();
      m.on("click", this.onClick);
      m.on("dblclick", this.onDblClick);
      m.on("mousemove", this.onMove);
      m.on("mousedown", this.onDown);
      m.on("touchstart", this.onDown);
      m.on("mouseup", this.onUp);
      m.on("touchend", this.onUp);
      m.on("touchmove", this.onMove);
      m.getCanvas().addEventListener("mouseleave", this.onLeave);
    } else {
      m.off("click", this.onClick);
      m.off("dblclick", this.onDblClick);
      m.off("mousemove", this.onMove);
      m.off("mousedown", this.onDown);
      m.off("touchstart", this.onDown);
      m.off("mouseup", this.onUp);
      m.off("touchend", this.onUp);
      m.off("touchmove", this.onMove);
      m.getCanvas().removeEventListener("mouseleave", this.onLeave);
      // Re-enabled on the next frame, so a closing double-click does not zoom.
      setTimeout(() => {
        if (!this.removed) m.doubleClickZoom.enable();
      }, 0);
      this.hover = null;
      this.drag = null;
    }
    this.setCursor();
    this.paint();
  }

  /** Removes the drawing and its handlers from the map. */
  remove() {
    this.setEditing(false);
    this.removed = true;
    for (const l of ["corner", "mid", "line", "guide", "fill"]) if (this.map.getLayer(`${this.src}-${l}`)) this.map.removeLayer(`${this.src}-${l}`);
    if (this.map.getSource(this.src)) this.map.removeSource(this.src);
  }

  private pos(e: { lngLat: { lng: number; lat: number } }): Pos {
    return [round(e.lngLat.lng), round(e.lngLat.lat)];
  }

  /** The corner nearest the screen point within HIT_PX, or of a midpoint (as -1 - edge index), or null. */
  private hitAt(x: number, y: number): number | null {
    let best: number | null = null;
    let bestD = HIT_PX;
    const corners = this.state.corners;
    corners.forEach((c, i) => {
      const p = this.map.project(c);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= bestD) {
        best = i;
        bestD = d;
      }
    });
    if (best !== null || !this.state.closed) return best;
    corners.forEach((c, i) => {
      const p = this.map.project(midpoint(c, corners[(i + 1) % corners.length]!));
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= bestD) {
        best = -1 - i;
        bestD = d;
      }
    });
    return best;
  }

  private onClick = (e: MapMouseEvent) => {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    const hit = this.hitAt(e.point.x, e.point.y);
    this.opts.onEvent({ type: "click", at: this.pos(e), hit: hit !== null && hit >= 0 ? hit : undefined });
  };

  private onDblClick = (e: MapMouseEvent) => {
    e.preventDefault();
    this.opts.onEvent({ type: "close" });
  };

  private onDown = (e: MapMouseEvent | MapTouchEvent) => {
    if ("originalEvent" in e && "touches" in e.originalEvent && e.originalEvent.touches.length > 1) return;
    const hit = this.hitAt(e.point.x, e.point.y);
    if (hit === null) return;
    // Holding a handle drags it instead of panning the map.
    e.preventDefault();
    this.drag = hit < 0 ? { index: -1 - hit, mid: true, moved: false, x: e.point.x, y: e.point.y } : { index: hit, mid: false, moved: false, x: e.point.x, y: e.point.y };
  };

  private onMove = (e: MapMouseEvent | MapTouchEvent) => {
    if (this.drag) {
      // A press that wobbles a pixel or two is still a click (on the first corner, it closes the ring).
      if (!this.drag.moved && Math.hypot(e.point.x - this.drag.x, e.point.y - this.drag.y) < 4) return;
      if (this.drag.mid) {
        // A midpoint becomes a corner only once it is dragged; a plain click on it changes nothing.
        this.opts.onEvent({ type: "insert", after: this.drag.index, at: this.pos(e) });
        this.drag = { ...this.drag, index: this.drag.index + 1, mid: false, moved: true };
        return;
      }
      this.drag.moved = true;
      this.opts.onEvent({ type: "move", index: this.drag.index, to: this.pos(e) });
      return;
    }
    this.hover = this.pos(e);
    this.setCursor(this.hitAt(e.point.x, e.point.y));
    if (!this.state.closed) this.paint();
  };

  private onUp = () => {
    if (this.drag?.moved || this.drag?.mid) {
      // The click that ends a drag is not a new corner.
      this.suppressClick = true;
      setTimeout(() => (this.suppressClick = false), 0);
    }
    this.drag = null;
  };

  private onLeave = () => {
    this.hover = null;
    this.paint();
  };

  private setCursor(hit: number | null = null) {
    const canvas = this.map.getCanvas();
    if (!this.editing) canvas.style.cursor = "";
    else if (hit !== null) canvas.style.cursor = hit === 0 && !this.state.closed && this.state.corners.length >= 3 ? "pointer" : "move";
    else canvas.style.cursor = this.state.closed ? "" : "crosshair";
  }

  private paint() {
    const { corners, closed } = this.state;
    const f: Feature[] = [];
    const invalid = closed && crossesItself(corners);
    if (closed && corners.length >= 3) {
      f.push({ type: "Feature", properties: { kind: "ring", invalid }, geometry: { type: "Polygon", coordinates: [ringOf(corners)] } });
    } else if (corners.length >= 2) {
      f.push({ type: "Feature", properties: { kind: "path", invalid: false }, geometry: { type: "LineString", coordinates: corners } });
    }
    if (this.editing && !closed && this.hover && corners.length) {
      const guide = corners.length >= 2 ? [corners[corners.length - 1]!, this.hover, corners[0]!] : [corners[0]!, this.hover];
      f.push({ type: "Feature", properties: { kind: "guide" }, geometry: { type: "LineString", coordinates: guide } });
    }
    if (this.editing) {
      if (closed) {
        corners.forEach((c, i) => {
          f.push({ type: "Feature", properties: { kind: "mid", after: i }, geometry: { type: "Point", coordinates: midpoint(c, corners[(i + 1) % corners.length]!) } });
        });
      }
      const canClose = !closed && corners.length >= 3;
      corners.forEach((c, i) => f.push({ type: "Feature", properties: { kind: "corner", index: i, closes: canClose && i === 0 }, geometry: { type: "Point", coordinates: c } }));
    }
    (this.map.getSource(this.src) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: f });
  }
}

const midpoint = (a: Pos, b: Pos): Pos => [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)];
