import { gpx, kml } from "@tmcw/togeojson";
import { strFromU8, unzipSync } from "fflate";
import type { FeatureCollection, Geometry } from "geojson";
import { lineLength, type Pos } from "@/components/map/geo";

export interface FileLine {
  name: string;
  coords: Pos[];
  lengthM: number;
}

export const GEO_FILE_ACCEPT = ".kml,.kmz,.gpx,.geojson,.json";

/**
 * Lines in a KML, KMZ (zipped KML), GPX or GeoJSON file, as candidates for an alignment. Multi-part lines are listed
 * part by part; heights are dropped.
 */
export async function linesFromFile(file: File): Promise<FileLine[]> {
  const name = file.name.toLowerCase();
  let fc: FeatureCollection<Geometry | null>;
  if (name.endsWith(".kmz")) {
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const doc = Object.entries(files).find(([n]) => n.toLowerCase().endsWith(".kml"));
    if (!doc) throw new Error("The KMZ file holds no KML document");
    fc = kml(xml(strFromU8(doc[1])));
  } else if (name.endsWith(".kml")) fc = kml(xml(await file.text()));
  else if (name.endsWith(".gpx")) fc = gpx(xml(await file.text()));
  else if (name.endsWith(".geojson") || name.endsWith(".json")) {
    const j = JSON.parse(await file.text()) as { type: string };
    fc =
      j.type === "FeatureCollection"
        ? (j as FeatureCollection)
        : j.type === "Feature"
          ? { type: "FeatureCollection", features: [j as never] }
          : { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: j as Geometry }] };
  } else throw new Error("Use a KML, KMZ, GPX or GeoJSON file");

  const out: FileLine[] = [];
  fc.features.forEach((f, i) => {
    const base = String((f.properties as Record<string, unknown> | null)?.name ?? `Line ${i + 1}`);
    const add = (coords: number[][], suffix = "") => {
      const c = coords.map((p) => [p[0]!, p[1]!] as Pos).filter((p, k, all) => k === 0 || p[0] !== all[k - 1]![0] || p[1] !== all[k - 1]![1]);
      if (c.length >= 2) out.push({ name: base + suffix, coords: c, lengthM: lineLength(c) });
    };
    const g = f.geometry;
    if (!g) return;
    if (g.type === "LineString") add(g.coordinates);
    else if (g.type === "MultiLineString") g.coordinates.forEach((part, k) => add(part, g.coordinates.length > 1 ? ` (part ${k + 1})` : ""));
    else if (g.type === "GeometryCollection") for (const sub of g.geometries) if (sub.type === "LineString") add(sub.coordinates);
  });
  if (!out.length) throw new Error("No lines found in the file. Draw the centreline as a path or line and export it again.");
  return out;
}

/** Joins lines end to end in the given order, flipping a line where that makes the joint shorter. */
export function joinLines(lines: FileLine[]): FileLine {
  const coords: Pos[] = [...lines[0]!.coords];
  for (const l of lines.slice(1)) {
    const last = coords[coords.length - 1]!;
    const d = (p: Pos) => Math.hypot(p[0] - last[0], p[1] - last[1]);
    const next = d(l.coords[0]!) <= d(l.coords[l.coords.length - 1]!) ? l.coords : [...l.coords].reverse();
    coords.push(...(next[0]![0] === last[0] && next[0]![1] === last[1] ? next.slice(1) : next));
  }
  return { name: "All lines joined", coords, lengthM: lineLength(coords) };
}

function xml(text: string) {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("The file is not valid XML");
  return doc;
}
