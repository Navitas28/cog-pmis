/**
 * Adds the CAD side of the "Mantri Flora (CAD test)" project (run load.ts first): uploads the five client DWGs, approves
 * them, gives each block a footprint taken from the drawings, places each plan on its levels and maps some rooms to zones.
 * Through the public API of a RUNNING app and CAD converter, the way people would.
 *   npx tsx docs/mantri-flora-test/cad.ts
 * Environment: API_URL (default http://localhost:3101/api/v1), DWG_DIR (default docs/samples/cad).
 */
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { toLocal, toLonLat, type CadBox, type CadDrawing } from "../../packages/shared/src/index";
import { buildBatches } from "../../apps/web/src/features/cad/drawing/build";
import { faceAt, silhouette } from "../../apps/web/src/features/cad/drawing/faces";

const API = process.env.API_URL ?? "http://localhost:3101/api/v1";
const DWG_DIR = process.env.DWG_DIR ?? path.join(__dirname, "../samples/cad");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Session {
  cookie = "";
  constructor(readonly label: string) {}
  async call(method: string, url: string, body?: unknown) {
    const res = await fetch(`${API}${url}`, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) this.cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }
  async ok(method: string, url: string, body?: unknown) {
    const r = await this.call(method, url, body);
    if (r.status >= 300) throw new Error(`${this.label} ${method} ${url} -> ${r.status} ${JSON.stringify(r.body).slice(0, 500)}`);
    return r.body;
  }
}
async function login(label: string, phone: string) {
  const s = new Session(label);
  const sent = await s.ok("POST", "/auth/otp/request", { phone });
  await s.ok("POST", "/auth/otp/verify", { phone, code: sent.devCode });
  return s;
}

/** The sheets: which levels of every block each shows (the typical plan serves six floors). */
const SHEETS = [
  { key: "B", file: "20060509-BASEMENT-FLOOR-PLAN.dwg", name: "Basement floor plan", levels: ["B"] },
  { key: "G", file: "20060921-GROUND FLOOR PLAN.dwg", name: "Ground floor plan", levels: ["G"] },
  { key: "F", file: "20060921-FIRSTFLOORPLAN.dwg", name: "First floor plan", levels: ["1"] },
  { key: "T", file: "20060921-typical floor plan2,4,5,8,9 & 10.dwg", name: "Typical floor plan (floors 2, 4, 5, 8, 9, 10)", levels: ["2", "4", "5", "8", "9", "10"] },
  { key: "R", file: "mantri flora terrace 14.06.07dwg.dwg", name: "Terrace plan", levels: [] as string[] },
] as const;
const BLOCKS = ["A", "B", "C", "D", "E"];

async function main() {
  const pm = await login("pm", "+919000000002");
  const qs = await login("qs", "+919000000004");
  const projects = (await pm.ok("GET", "/projects")) as any[];
  const pid = projects.find((p) => p.code === "MFT")?.id as string;
  if (!pid) throw new Error("Run load.ts first: project MFT not found");
  const P = `/projects/${pid}`;

  // ---- 1. Upload, derive and approve the drawings ----
  console.log("1. Drawings");
  let folder = ((await pm.ok("GET", `${P}/design`)) as any).folders.find((f: any) => f.name === "Drawings")?.id as string | undefined;
  folder ??= (await pm.ok("POST", `${P}/design/folders`, { name: "Drawings" })).id;
  const existing = ((await pm.ok("GET", `${P}/design`)) as any).files as any[];
  const files = new Map<string, { fileId: string; versionId: string }>();
  for (const sh of SHEETS) {
    const have = existing.find((f) => f.name === sh.name);
    if (have) {
      files.set(sh.key, { fileId: have.id, versionId: have.latest.id });
      continue;
    }
    const bytes = fs.readFileSync(path.join(DWG_DIR, sh.file));
    const started = await pm.ok("POST", `${P}/design/files/uploads`, { folderId: folder, name: sh.name, fileType: "Drawing", file: { fileName: sh.file.replace(/[^A-Za-z0-9._ -]/g, "_"), size: bytes.length } });
    const put = await fetch(started.upload.url, { method: "PUT", body: bytes, headers: started.upload.headers });
    if (!put.ok) throw new Error(`upload of ${sh.file}: ${put.status}`);
    await pm.ok("POST", `${P}/design/files/${started.fileId}/versions/${started.versionId}/complete`);
    files.set(sh.key, { fileId: started.fileId, versionId: started.versionId });
    console.log(`  uploaded ${sh.name}`);
  }
  const drawings = new Map<string, CadDrawing>();
  for (const sh of SHEETS) {
    const { fileId, versionId } = files.get(sh.key)!;
    for (let i = 0; i < 90; i++) {
      const d = (await pm.ok("GET", `${P}/design/files/${fileId}`)).latest.derivation;
      if (d?.status === "ready") break;
      if (d?.status === "failed" || d?.status === "unsupported") throw new Error(`${sh.name}: ${d.error}`);
      await sleep(3000);
    }
    const res = await fetch(`${API}${P}/design/files/${fileId}/versions/${versionId}/derived/drawing`, { headers: { cookie: pm.cookie } });
    drawings.set(sh.key, JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8")) as CadDrawing);
    const f = await pm.ok("GET", `${P}/design/files/${fileId}`);
    if (f.rights.approve === false && f.status !== "approved") {
      // The uploader cannot approve their own file: the quantity surveyor does.
    }
    const qf = await qs.ok("GET", `${P}/design/files/${fileId}`);
    if (qf.status === "draft" && qf.rights.approve) await qs.ok("POST", `${P}/design/files/${fileId}/approve`, {});
    console.log(`  ${sh.name}: ready, ${drawings.get(sh.key)!.paths.length} paths, ${drawings.get(sh.key)!.regions.length} regions`);
  }

  // ---- 2. Where each block is on each sheet ----
  // The sheets draw one site layout, each in its own place on the drawing sheet: the first floor sheet's wall clusters give
  // the blocks, and the other sheets are the same layout moved. How far is read from the BLOCK A to E labels.
  const labelsOf = (d: CadDrawing) => {
    const m = new Map<string, [number, number]>();
    for (const t of d.texts) if (/^\s*block\s+[a-e]\s*$/i.test(t.s)) m.set(t.s.trim().slice(-1).toUpperCase(), [t.x, t.y]);
    return m;
  };
  const fd = drawings.get("F")!;
  const a0 = fd.areas[0]!;
  // Where each block is on the first floor sheet, as a window round it (read off a rendering of the sheet, in pixels of a
  // 1800 px wide picture of the sheet's main area). The sheet draws the blocks side by side with links between them, so a
  // window per block keeps a neighbour's wing out of the outline.
  const SHEET_W = 1800;
  const scale = SHEET_W / (a0[2] - a0[0]);
  const PX: Record<string, [number, number, number, number]> = {
    A: [1318, 55, 1760, 640],
    B: [858, 55, 1290, 640],
    C: [240, 185, 845, 745],
    D: [100, 755, 672, 1230],
    E: [100, 1262, 672, 1712],
  };
  const fLabels = labelsOf(fd);
  const fBoxes = new Map<string, CadBox>();
  const fRings = new Map<string, number[]>();
  const batches = buildBatches(fd);
  const wallLayers = new Set(fd.layers.map((l, i) => (/^(wall|wall-hatch|col-hatch|bld-out-line|balcony-line)$/i.test(l.name) ? i : -1)).filter((i) => i >= 0));
  for (const b of BLOCKS) {
    const w = PX[b]!;
    const box: CadBox = [a0[0] + w[0] / scale, a0[3] - w[3] / scale, a0[0] + w[2] / scale, a0[3] - w[1] / scale];
    const sil = silhouette(batches, wallLayers, box, { unitsPerMetre: 1000, cellM: 0.2, closeM: 1.2 });
    if (!sil) continue;
    fBoxes.set(b, box);
    fRings.set(b, sil.ring);
    console.log(`  Block ${b} outline: ${sil.areaM2} m2, ${sil.ring.length / 2} corners`);
  }
  /** The first floor box of a block moved onto another sheet, or null when that sheet draws the block somewhere else. */
  const shifts = new Map<string, Map<string, [number, number]>>();
  for (const sh of SHEETS) {
    const labels = labelsOf(drawings.get(sh.key)!);
    const per = new Map<string, [number, number]>();
    for (const b of BLOCKS) {
      const l = labels.get(b);
      const f = fLabels.get(b);
      if (l && f) per.set(b, [l[0] - f[0], l[1] - f[1]]);
    }
    const ref = per.get("A");
    const ok = new Map<string, [number, number]>();
    if (ref) for (const [b, v] of per) if (Math.hypot(v[0] - ref[0], v[1] - ref[1]) < 4000) ok.set(b, ref);
    shifts.set(sh.key, ok);
    console.log(`  ${sh.name}: moved by ${ref ? ref.map(Math.round).join(",") : "?"}, blocks that follow: ${[...ok.keys()].join(",") || "none"}`);
  }
  const boxes = new Map<string, Map<string, CadBox>>();
  for (const sh of SHEETS) {
    const map = new Map<string, CadBox>();
    for (const [b, v] of shifts.get(sh.key)!) {
      const fb = fBoxes.get(b);
      if (fb) map.set(b, [fb[0] + v[0], fb[1] + v[1], fb[2] + v[0], fb[3] + v[1]]);
    }
    boxes.set(sh.key, map);
  }

  // ---- 3. Footprints from the first floor sheet, A at the map anchor ----
  console.log("2. Footprints and levels");
  const a = fBoxes.get("A");
  if (!a) throw new Error("Block A was not found on the first floor sheet");
  const centre = [(a[0] + a[2]) / 2, (a[1] + a[3]) / 2] as const;
  const anchor = { lon: 77.7482, lat: 12.9703 };
  const rows = (await pm.ok("GET", `${P}/locations`)) as any[];
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const lonLat = (flat: number[]) => {
    const out: [number, number][] = [];
    for (let i = 0; i < flat.length; i += 2) out.push(toLonLat(anchor, [(flat[i]! - centre[0]) / 1000, (flat[i + 1]! - centre[1]) / 1000]));
    out.push(out[0]!);
    return out;
  };
  for (const b of BLOCKS) {
    const box = fBoxes.get(b);
    if (!box) continue;
    const tower = byCode.get(`T${b}`);
    const ground = byCode.get(`T${b}-G`);
    let ringFlat = fRings.get(b)!;
    const put = (flat: number[]) => pm.call("PUT", `${P}/space/buildings/${tower.id}`, { footprint: { type: "Polygon", coordinates: [lonLat(flat)] }, groundLevelNodeId: ground.id, groundLevelHeightM: 3.6, typicalLevelHeightM: 3.0, belowGroundLevelHeightM: 3.3 });
    let res = await put(ringFlat);
    if (res.status >= 300) {
      // An outline that crosses itself after simplifying: the box round it instead.
      console.log(`  Block ${b}: outline refused (${JSON.stringify(res.body).slice(0, 120)}), using its bounding box`);
      ringFlat = [box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3]];
      res = await put(ringFlat);
      if (res.status >= 300) throw new Error(`Block ${b} footprint: ${JSON.stringify(res.body).slice(0, 200)}`);
    }
    console.log(`  Block ${b}: footprint of ${ringFlat.length / 2} corners`);
  }
  const model = (await pm.ok("GET", `${P}/space`)) as any;
  const origin = model.origin as { lon: number; lat: number };
  const world = (b: CadBox, x: number, y: number): [number, number] => toLocal(origin, toLonLat(anchor, [(x - centre[0]) / 1000, (y - centre[1]) / 1000]));

  // ---- 4. Place every sheet on its levels ----
  console.log("3. Plans on levels");
  const plans: { sheet: string; block: string; id: string }[] = [];
  for (const sh of SHEETS) {
    if (!sh.levels.length) continue;
    const { fileId, versionId } = files.get(sh.key)!;
    for (const b of BLOCKS) {
      const box = boxes.get(sh.key)!.get(b);
      const fb = fBoxes.get(b);
      if (!box || !fb) continue;
      const tower = byCode.get(`T${b}`);
      const levelNodeIds = sh.levels.map((l) => byCode.get(`T${b}-${l}`)?.id).filter(Boolean);
      // The south-west corner is the tower's own reference point; the second point is named for the sheet, at the width this sheet draws.
      const sw = world(fb, fb[0], fb[1]);
      const widthM = (fb[2] - fb[0]) / 1000;
      const res = await pm.call("PUT", `${P}/space/plans`, {
        fileId,
        versionId,
        columnNodeId: tower.id,
        levelNodeIds,
        metresPerUnit: 0.001,
        clip: [box[0] - 500, box[1] - 500, box[2] + 500, box[3] + 500],
        references: [
          { name: "SW", drawing: [box[0], box[1]], world: sw },
          { name: `E-${sh.key}`, drawing: [box[2], box[1]], world: [sw[0] + widthM, sw[1]] },
        ],
      });
      if (res.status >= 300) {
        console.log(`  ${sh.key} Block ${b}: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
        continue;
      }
      const placement = res.body.placements.find((p: any) => p.fileId === fileId && p.columnNodeId === tower.id);
      plans.push({ sheet: sh.key, block: b, id: placement.id });
      console.log(`  ${sh.name} on Block ${b}, levels ${sh.levels.join(",")}`);
    }
  }

  // ---- 5. Rooms of the first floor plan, picked inside and mapped to zones on Floor 1 ----
  console.log("4. Rooms");
  const d = drawings.get("F")!;
  const roomBatches = buildBatches(d);
  const barriers = new Set(d.layers.map((l, i) => (/^(wall|wall-hatch|col-hatch|door|window|beam|furn|fixture|plumb)$/i.test(l.name) ? i : -1)).filter((i) => i >= 0));
  for (const p of plans.filter((x) => x.sheet === "F")) {
    const box = fBoxes.get(p.block)!;
    const floor1 = byCode.get(`T${p.block}-1`);
    if (byCode.has(`${p.block}-1-Z1`)) {
      console.log(`  Block ${p.block}: rooms already there`);
      continue;
    }
    const texts = d.texts.filter((t) => t.x > box[0] && t.x < box[2] && t.y > box[1] && t.y < box[3] && /^(living|m\.? ?bed ?room|bed ?room-?\d|utility|dining|toilet|kitchen)$/i.test(t.s.trim()));
    const seen = new Set<string>();
    const picked: { label: string }[] = [];
    for (const t of texts) {
      if (picked.length >= 8) break;
      const res = faceAt(roomBatches, barriers, t.x + t.h * 3, t.y + t.h / 2, { unitsPerMetre: 1000, gapM: 0.6 });
      if (!res.ok || res.areaM2 < 3 || res.areaM2 > 45) continue;
      const k = res.ring.map(Math.round).join(",");
      if (seen.has(k)) continue;
      seen.add(k);
      await pm.ok("POST", `${P}/space/plans/${p.id}/regions`, { ring: res.ring, label: t.s.trim() });
      picked.push({ label: t.s.trim() });
    }
    if (!picked.length) continue;
    let view = (await pm.ok("GET", `${P}/space/plans/${p.id}/mapping`)) as any;
    const manual = view.regions.filter((r: any) => r.manual);
    const zones: string[] = [];
    for (const [i, m] of manual.entries()) {
      const made = await pm.ok("POST", `${P}/locations`, { parentId: floor1.id, nodeType: "zone", name: `${m.label ?? "Room"} ${i + 1}`, code: `${p.block}-1-Z${i + 1}` });
      zones.push(made.id);
    }
    view = (await pm.ok("GET", `${P}/space/plans/${p.id}/mapping`)) as any;
    const saved = await pm.ok("PUT", `${P}/space/plans/${p.id}/mapping`, {
      pattern: "{label}",
      layerRoles: Object.fromEntries(view.layers.map((l: any) => [l.name, l.role])),
      regions: manual.map((m: any, i: number) => ({ levelNodeId: floor1.id, regionKey: m.key, nodeId: zones[i] })),
    });
    console.log(`  Block ${p.block}: ${saved.written} rooms shaped on Floor 1`);
  }
  console.log(`\nDone. Project id ${pid}. 3D view: http://localhost:5180/projects/${pid}/space`);
}

main().catch((e) => {
  console.error("\nFAILED:", e.message ?? e, e.cause ?? "");
  process.exit(1);
});
