import { CAD_DRAWING_VERSION, type CadDrawing } from "@pmis/shared";
import { CadConverter, type DerivedBundle } from "./cad-converter.port";

/** A one-pixel PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const areaOf = (ring: number[]) => {
  let a = 0;
  for (let i = 0, n = ring.length / 2, j = n - 1; i < n; j = i++) a += ring[j * 2]! * ring[i * 2 + 1]! - ring[i * 2]! * ring[j * 2 + 1]!;
  return a / 2;
};

/** The smallest drawing the schema accepts, with one line. */
export function fixtureDrawing(fileName: string, format: "dxf" | "dwg" = "dxf", rooms: { label: string; ring: number[] }[] = []): CadDrawing {
  return {
    version: CAD_DRAWING_VERSION,
    source: { format, release: "AC1018", fileName, converter: "fixture 1" },
    units: { insunits: 4, unitName: "millimetres", metresPerUnit: 0.001 },
    offset: [0, 0],
    extents: [0, 0, 100, 50],
    robustExtents: [-5, -5, 105, 55],
    areas: [[-5, -5, 105, 55]],
    layers: [{ name: "WALLS", color: "#ff0000", on: true, entityCount: 1 }],
    paths: [{ l: 0, p: [0, 0, 100, 0, 100, 50, 0, 50], c: true }],
    fills: [],
    texts: [{ l: 0, s: "Room", x: 50, y: 25, h: 5, r: 0 }],
    regions: rooms.map((r) => ({ key: `room-${r.label}`, l: 0, ring: r.ring, area: Math.abs(areaOf(r.ring)), label: r.label, source: "polyline" as const })),
    layouts: [],
    warnings: [],
    stats: { entities: { LINE: 1 }, unsupported: {}, xrefs: [] },
  };
}

/** For tests: derives what `behave` says, and remembers the calls. No converter service needed. */
export class FixtureCadConverter extends CadConverter {
  readonly configured = true;
  readonly calls: { fileName: string; size: number }[] = [];
  /** Rooms (label and ring in drawing units) a drawing of this name has; none by default. */
  rooms: (fileName: string) => { label: string; ring: number[] }[] = () => [];
  /** The drawing offset a drawing of this name was normalised with. */
  offset: (fileName: string) => [number, number] = () => [0, 0];
  behave: (fileName: string) => Promise<DerivedBundle> | DerivedBundle = (fileName) => {
    const drawing = fixtureDrawing(fileName, /\.dwg$/i.test(fileName) ? "dwg" : "dxf", this.rooms(fileName));
    drawing.offset = this.offset(fileName);
    return { drawing, drawingJson: Buffer.from(JSON.stringify(drawing)), thumbnail: PNG, ...(drawing.source.format === "dwg" ? { convertedDxf: Buffer.from("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n") } : {}) };
  };

  async derive(bytes: Buffer, fileName: string): Promise<DerivedBundle> {
    this.calls.push({ fileName, size: bytes.length });
    return this.behave(fileName);
  }
}
