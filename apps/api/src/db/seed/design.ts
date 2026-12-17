/**
 * Design files on the demo projects (domain model 16, ADR 0035): folders on both, and on the building project
 * WFR-01 a small set of files in every status, so each screen and button can be tried without uploading first.
 * The files are real: a generated PDF per version, a photo and a small DXF drawing, written to object storage.
 * If storage cannot be reached, the files are skipped with a warning and only the folders are seeded.
 *
 * Left for the demo: nothing is frozen (one file is still a draft, so the freeze is blocked until it is approved),
 * and no tasks are made, so the demo's task lists stay as they are.
 */
import { and, eq } from "drizzle-orm";
import { designVersionKey } from "../../storage/keys";
import { StorageService } from "../../storage/storage.service";
import * as s from "../schema";
import { day, type Tx } from "./helpers";

const TABS = ["Drawings", "Specifications", "Models"];

type Status = "draft" | "reviewed" | "approved" | "rejected" | "client_rejected";
type Who = "pm" | "qs";

interface SeedVersion {
  by: Who;
  /** Days ago. */
  ago: number;
  note: string;
  status: Status;
  /** Who reviewed or decided it, days ago, and why. */
  review?: { by: Who; ago: number };
  decision?: { by: Who; ago: number; note?: string };
  fileName: string;
}

interface SeedFile {
  name: string;
  type: string;
  folder: "Drawings" | "Working drawings" | "Specifications";
  versions: SeedVersion[];
}

const FILES: SeedFile[] = [
  {
    name: "Ground floor plan",
    type: "Drawing",
    folder: "Drawings",
    versions: [
      { by: "pm", ago: 14, note: "First issue", status: "rejected", decision: { by: "qs", ago: 12, note: "Staircase width is below the code minimum" }, fileName: "ground-floor-plan-v1.pdf" },
      { by: "pm", ago: 10, note: "Staircase widened to 1.2 m", status: "approved", decision: { by: "qs", ago: 8 }, fileName: "ground-floor-plan-v2.pdf" },
    ],
  },
  {
    name: "Typical floor plan",
    type: "Drawing",
    folder: "Drawings",
    versions: [{ by: "pm", ago: 9, note: "Floors 1 to 7", status: "reviewed", review: { by: "qs", ago: 6 }, fileName: "typical-floor-plan.pdf" }],
  },
  {
    name: "Front elevation",
    type: "Drawing",
    folder: "Drawings",
    versions: [{ by: "pm", ago: 3, note: "Colour scheme to be confirmed", status: "draft", fileName: "front-elevation.png" }],
  },
  {
    name: "Roof plan",
    type: "Drawing",
    folder: "Drawings",
    versions: [{ by: "pm", ago: 20, note: "Flat roof with water tank", status: "client_rejected", decision: { by: "qs", ago: 15, note: "The customer wants a terrace garden on the roof" }, fileName: "roof-plan.pdf" }],
  },
  {
    name: "Staircase detail",
    type: "CAD file",
    folder: "Working drawings",
    versions: [{ by: "pm", ago: 7, note: "Section and reinforcement", status: "approved", decision: { by: "qs", ago: 5 }, fileName: "staircase-detail.dxf" }],
  },
  {
    name: "Finishes schedule",
    type: "Specification",
    folder: "Specifications",
    versions: [{ by: "qs", ago: 11, note: "Floors, walls and ceilings by room", status: "approved", decision: { by: "pm", ago: 9 }, fileName: "finishes-schedule.pdf" }],
  },
];

/** A valid one-page PDF with a few lines of text, so the viewer has something to show. */
function pdf(lines: string[]): Buffer {
  const esc = (t: string) => t.replace(/[\\()]/g, "\\$&");
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 20 : 12} Tf 60 ${760 - (i === 0 ? 0 : 30 + i * 22)} Td (${esc(l)}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out);
}

/** A small ASCII DXF: a stair flight in plan with its walls, treads, a landing, a column and labels, on four layers. */
export function sampleDxf(): string {
  const out: (string | number)[] = [];
  const g = (code: number, value: string | number) => out.push(String(code).padStart(3, " "), value);
  const layers: [string, number][] = [["WALLS", 7], ["STAIR", 5], ["COLUMNS", 1], ["TEXT", 3]];
  g(0, "SECTION"); g(2, "HEADER"); g(9, "$ACADVER"); g(1, "AC1015"); g(0, "ENDSEC");
  g(0, "SECTION"); g(2, "TABLES");
  g(0, "TABLE"); g(2, "LTYPE"); g(70, 1); g(0, "LTYPE"); g(2, "CONTINUOUS"); g(70, 0); g(3, "Solid line"); g(72, 65); g(73, 0); g(40, 0); g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "LAYER"); g(70, layers.length);
  for (const [name, color] of layers) { g(0, "LAYER"); g(2, name); g(70, 0); g(62, color); g(6, "CONTINUOUS"); }
  g(0, "ENDTAB"); g(0, "ENDSEC");
  g(0, "SECTION"); g(2, "ENTITIES");
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number) => { g(0, "LINE"); g(8, layer); g(10, x1); g(20, y1); g(30, 0); g(11, x2); g(21, y2); g(31, 0); };
  const poly = (layer: string, pts: [number, number][]) => { g(0, "LWPOLYLINE"); g(8, layer); g(100, "AcDbEntity"); g(100, "AcDbPolyline"); g(90, pts.length); g(70, 1); for (const [x, y] of pts) { g(10, x); g(20, y); } };
  const text = (layer: string, x: number, y: number, h: number, t: string) => { g(0, "TEXT"); g(8, layer); g(10, x); g(20, y); g(30, 0); g(40, h); g(1, t); };
  // Stair well, 3000 x 5400 mm, inside 230 mm walls.
  poly("WALLS", [[0, 0], [3000, 0], [3000, 5400], [0, 5400]]);
  poly("WALLS", [[-230, -230], [3230, -230], [3230, 5630], [-230, 5630]]);
  // 15 treads of 250 mm in two flights, with a 1200 mm wide landing between them.
  poly("STAIR", [[0, 0], [1200, 0], [1200, 3750], [0, 3750]]);
  poly("STAIR", [[1800, 1650], [3000, 1650], [3000, 5400], [1800, 5400]]);
  for (let i = 1; i < 15; i++) { line("STAIR", 0, i * 250, 1200, i * 250); line("STAIR", 1800, 1650 + i * 250, 3000, 1650 + i * 250); }
  poly("STAIR", [[0, 3750], [3000, 3750], [3000, 5400], [1800, 5400], [1800, 3750]]);
  g(0, "CIRCLE"); g(8, "COLUMNS"); g(10, 1500); g(20, 600); g(30, 0); g(40, 150);
  g(0, "ARC"); g(8, "STAIR"); g(10, 600); g(20, 0); g(30, 0); g(40, 500); g(50, 0); g(51, 90);
  text("TEXT", 150, 4600, 180, "UP");
  text("TEXT", 1900, 600, 160, "LANDING 1200 x 3000");
  text("TEXT", 0, -600, 220, "STAIRCASE DETAIL - PLAN (SAMPLE)");
  text("TEXT", 0, -950, 140, "All dimensions in mm");
  g(0, "ENDSEC"); g(0, "EOF");
  return `${out.join("\n")}\n`;
}

async function bytesOf(file: SeedFile, v: SeedVersion, n: number): Promise<{ bytes: Buffer; mime: string }> {
  if (v.fileName.endsWith(".png")) {
    const { default: sharp } = await import("sharp");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="#e8eefc"/><rect x="200" y="140" width="800" height="460" fill="#fff" stroke="#3b5bdb" stroke-width="4"/><text x="600" y="90" font-size="40" text-anchor="middle" font-family="Helvetica" fill="#1e2a55">${file.name} (sample)</text></svg>`;
    return { bytes: await sharp(Buffer.from(svg)).png().toBuffer(), mime: "image/png" };
  }
  if (v.fileName.endsWith(".dxf")) return { bytes: Buffer.from(sampleDxf()), mime: "application/dxf" };
  return { bytes: pdf([file.name, `Version ${n} - sample drawing for the demo`, v.note, "Replace it by uploading a real file."]), mime: "application/pdf" };
}

export async function seedDesign(tx: Tx, ctx: { tenantId: string; createdBy: string; qs: string }) {
  const { tenantId } = ctx;
  const people: Record<Who, string> = { pm: ctx.createdBy, qs: ctx.qs };
  const storage = new StorageService();
  const ago = (n: number) => new Date(Date.now() - n * day);

  for (const code of ["WFR-01", "SH17-W"]) {
    const [project] = await tx.select({ id: s.projects.id }).from(s.projects).where(and(eq(s.projects.tenantId, tenantId), eq(s.projects.code, code)));
    if (!project) continue;
    // Already seeded, or the team made its own folders: leave them alone.
    const [have] = await tx.select({ id: s.designFolders.id }).from(s.designFolders).where(and(eq(s.designFolders.tenantId, tenantId), eq(s.designFolders.projectId, project.id))).limit(1);
    if (have) continue;
    let position = 0;
    const ids: Record<string, string> = {};
    for (const name of TABS) {
      const [row] = await tx.insert(s.designFolders).values({ tenantId, projectId: project.id, name, position: ++position, createdBy: ctx.createdBy }).returning({ id: s.designFolders.id });
      ids[name] = row!.id;
    }
    const [sub] = await tx
      .insert(s.designFolders)
      .values({ tenantId, projectId: project.id, parentId: ids.Drawings!, name: "Working drawings", position: position + 1, createdBy: ctx.createdBy })
      .returning({ id: s.designFolders.id });
    ids["Working drawings"] = sub!.id;
    if (code !== "WFR-01") continue;

    // The files go to storage first: without it there is nothing to open, so none are seeded.
    try {
      await storage.head("seed-probe");
    } catch (e) {
      console.warn(`Design files skipped: object storage is not reachable (${(e as Error).message}). Run docker compose up -d and seed again.`);
      continue;
    }

    let number = 0;
    for (const f of FILES) {
      const [file] = await tx
        .insert(s.designFiles)
        .values({ tenantId, projectId: project.id, folderId: ids[f.folder]!, number: ++number, name: f.name, fileType: f.type, createdBy: people[f.versions[0]!.by] })
        .returning({ id: s.designFiles.id });
      let n = 0;
      for (const v of f.versions) {
        n++;
        const { bytes, mime } = await bytesOf(f, v, n);
        const versionId = crypto.randomUUID();
        const key = designVersionKey(tenantId, project.id, versionId, v.fileName);
        await storage.put(key, bytes, mime);
        await tx.insert(s.designVersions).values({
          id: versionId,
          tenantId,
          fileId: file!.id,
          version: n,
          status: v.status,
          ready: true,
          storageKey: key,
          fileName: v.fileName,
          mimeType: mime,
          sizeBytes: bytes.length,
          note: v.note,
          uploadedBy: people[v.by],
          uploadedAt: ago(v.ago),
          reviewedBy: v.review ? people[v.review.by] : null,
          reviewedAt: v.review ? ago(v.review.ago) : null,
          decidedBy: v.decision ? people[v.decision.by] : null,
          decidedAt: v.decision ? ago(v.decision.ago) : null,
          decisionNote: v.decision?.note ?? null,
        });
        const events: { kind: string; at: Date; by: Who; note: string | null }[] = [{ kind: n === 1 ? "uploaded" : "new_version", at: ago(v.ago), by: v.by, note: v.note }];
        if (v.review) events.push({ kind: "reviewed", at: ago(v.review.ago), by: v.review.by, note: null });
        if (v.decision) {
          const kind = v.status === "client_rejected" ? "client_rejected" : v.status;
          // A customer rejection follows an approval.
          if (v.status === "client_rejected") events.push({ kind: "approved", at: ago(v.decision.ago + 1), by: v.decision.by, note: null });
          events.push({ kind, at: ago(v.decision.ago), by: v.decision.by, note: v.decision.note ?? null });
        }
        await tx.insert(s.designEvents).values(events.map((e) => ({ tenantId, fileId: file!.id, version: n, kind: e.kind, note: e.note, actorId: people[e.by], createdAt: e.at })));
      }
    }
  }
}
