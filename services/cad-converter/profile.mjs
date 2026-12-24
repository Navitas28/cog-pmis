/**
 * Profiles a folder of drawings through the running converter (docs/plans/unified-cad-viewer.md, slice 1):
 *   node services/cad-converter/profile.mjs docs/samples/cad [out/cad-profile] [http://localhost:9096]
 * Writes one JSON file per drawing and report.md. Both name the files, so they stay out of the repository.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, strFromU8, unzipSync } from "fflate";

const [folder, out = "out/cad-profile", url = "http://localhost:9096"] = process.argv.slice(2);
if (!folder) throw new Error("Give the folder of drawings to profile");
mkdirSync(out, { recursive: true });
const mb = (n) => (n / 1024 / 1024).toFixed(1);
const rows = [];
for (const name of readdirSync(folder).filter((f) => /\.(dwg|dxf)$/i.test(f)).sort()) {
  const bytes = readFileSync(join(folder, name));
  const started = Date.now();
  const res = await fetch(`${url}/derive?fileName=${encodeURIComponent(name)}`, { method: "POST", body: bytes });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (!res.ok) {
    rows.push({ name, size: mb(bytes.length), seconds, failed: `${res.status} ${(await res.text()).slice(0, 200)}` });
    continue;
  }
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const json = files["drawing.v1.json"];
  const d = JSON.parse(strFromU8(json));
  const bySource = {};
  for (const r of d.regions) bySource[r.source] = (bySource[r.source] ?? 0) + 1;
  const row = {
    name,
    size: mb(bytes.length),
    seconds,
    release: d.source.release ?? "",
    drawingMb: mb(json.length),
    gzipMb: mb(gzipSync(json).length),
    units: d.units.unitName ?? "not said",
    plans: d.areas.length,
    layouts: d.layouts.length,
    xrefs: d.stats.xrefs.length,
    layers: d.layers.length,
    paths: d.paths.length,
    texts: d.texts.length,
    regions: d.regions.length,
    labelled: d.regions.length ? `${Math.round((100 * d.regions.filter((r) => r.label).length) / d.regions.length)}%` : "-",
    sources: Object.entries(bySource).map(([k, n]) => `${k} ${n}`).join(", "),
    notDrawn: Object.entries(d.stats.unsupported).map(([k, n]) => `${k} ${n}`).join(", ") || "none",
  };
  writeFileSync(join(out, `${name}.json`), JSON.stringify({ ...row, layerNames: d.layers.map((l) => l.name), entities: d.stats.entities, warnings: d.warnings }, null, 2));
  rows.push(row);
}
const columns = ["name", "release", "size", "seconds", "drawingMb", "gzipMb", "units", "plans", "layouts", "xrefs", "layers", "paths", "texts", "regions", "labelled", "sources", "notDrawn", "failed"];
writeFileSync(join(out, "report.md"), [`# Drawing profile`, "", `| ${columns.join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${columns.map((c) => r[c] ?? "").join(" | ")} |`), ""].join("\n"));
console.log(readFileSync(join(out, "report.md"), "utf8"));
