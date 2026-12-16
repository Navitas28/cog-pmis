/**
 * Start states of playlists 4 and 8 of the help videos (docs/video-series.md, section 4, "Start states"), built off
 * camera through the API of the video stack, for the sample company of sample-company.ts, like states.ts does for
 * playlist 3:
 *
 * - M1: a project, "Tamarind Grove", created from the invented MS Project file (import-files.ts), customer not set.
 * - M1c: M1 with its customer set (the start of video 4.3).
 * - M2: M1c plus the invented contract BOQ imported, its rows paired with the draft items, the tie chosen by hand.
 * - R0: a new empty 10 kilometre road project, "Hosakere Bypass", with its one package.
 * - R1: R0 plus stretches every 2.5 kilometres and a box culvert (end of video 8.1).
 * - R1b: R1 plus the road BOQ (the start of 8.2 is R1; this is for 8.3).
 * - R2: R1b plus the wet mix macadam spread over the stretches.
 * - R2p: R2 plus progress over a few ranges (the start of 8.4).
 *
 * The project manager builds every state, as on screen. Only invented files are used, never anything from docs/samples.
 */
import type { APIRequestContext } from "@playwright/test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { contractBoqFile, msProjectFile, TAMARIND } from "./import-files";
import { createCompany, PEOPLE } from "./sample-company";
import { apiAs, boqOf, importFile, locationsOf, ok } from "./states";

const FILES = path.join(__dirname, "../../docs/guides/files");
const DAY_MS = 86_400_000;
const todayUtc = () => Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}T00:00:00Z`);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Days the MS Project file moves by, a whole number of weeks: its first task, written for Monday 31 August 2026,
 * starts 8 to 14 days before the recording day, so the screens read the same on any day.
 */
export const programmeShiftDays = () => 7 * Math.floor((todayUtc() - 8 * DAY_MS - Date.UTC(2026, 7, 31)) / (7 * DAY_MS));

interface ProjectImportView {
  id: string;
  status: string;
  projectId: string | null;
  error: string | null;
}

/** Uploads the MS Project file as a new project, with the suggested outline roles, and creates it; returns its id. */
export async function importProject(api: APIRequestContext, fields: { code: string; name: string }): Promise<{ importId: string; projectId: string }> {
  const file = await msProjectFile(programmeShiftDays());
  const buffer = await readFile(file);
  const multipart = { file: { name: path.basename(file), mimeType: "application/xml", buffer }, code: fields.code, name: fields.name, vertical: "building", city: TAMARIND.city };
  let view = await ok<ProjectImportView>(await api.post("/api/v1/project-imports", { multipart }), "Uploading the MS Project file");
  const until = async (done: (v: ProjectImportView) => boolean, what: string) => {
    for (let i = 0; !done(view) && i < 240; i++) {
      if (view.status === "failed") throw new Error(`${what}: ${view.error}`);
      await new Promise((r) => setTimeout(r, 500));
      view = await ok<ProjectImportView>(await api.get(`/api/v1/project-imports/${view.id}`), "Reading the project import");
    }
    if (!done(view)) throw new Error(`${what}: still ${view.status}`);
  };
  await until((v) => v.status === "previewed", "Reading the MS Project file");
  view = await ok<ProjectImportView>(await api.post(`/api/v1/project-imports/${view.id}/commit`), "Creating the project");
  await until((v) => v.status === "committed" && !!v.projectId, "Creating the project");
  return { importId: view.id, projectId: view.projectId! };
}

interface Batch {
  id: string;
  status: string;
  counts: Record<string, number>;
}

/** Imports the contract BOQ, confirming the proposed pairs and pairing the tie (brick masonry) with the 230 mm row. */
async function importContractBoq(api: APIRequestContext, projectId: string) {
  const file = await contractBoqFile();
  const name = path.basename(file);
  const analysis = await ok<{ batch: { id: string }; sheet: string; headerRow: number; mapping: Record<string, number> }>(
    await api.post(`/api/v1/projects/${projectId}/imports/boq_item`, { multipart: { file: { name, mimeType: "application/octet-stream", buffer: await readFile(file) } } }),
    `Uploading ${name}`,
  );
  const id = analysis.batch.id;
  const settle = async (batch: Batch, busy: string) => {
    let b = batch;
    for (let i = 0; b.status === busy && i < 120; i++) {
      await new Promise((r) => setTimeout(r, 500));
      b = await ok<Batch>(await api.get(`/api/v1/imports/batches/${id}`), "Reading the import");
    }
    return b;
  };
  await settle(await ok<Batch>(await api.post(`/api/v1/imports/batches/${id}/dry-run`, { data: { sheet: analysis.sheet, headerRow: analysis.headerRow, mapping: analysis.mapping } }), `Checking ${name}`), "validating");
  for (let round = 0; round < 5; round++) {
    const view = await ok<{ pairs: { fileKey: string; draftId: string; confirmed: boolean }[]; ambiguous: { fileKey: string; draftIds: string[] }[]; file: { key: string; code: string }[] }>(
      await api.get(`/api/v1/imports/batches/${id}/boq-pairs`),
      "Reading the pairs",
    );
    const pairs = view.pairs.map((p) => ({ key: p.fileKey, recordId: p.draftId }));
    // The tie: the draft "Brick masonry" goes with the 230 mm row, C1.
    for (const a of view.ambiguous) {
      const code = view.file.find((f) => f.key === a.fileKey)?.code;
      if (code === "C1") pairs.push({ key: a.fileKey, recordId: a.draftIds[0]! });
    }
    if (view.pairs.every((p) => p.confirmed) && !view.ambiguous.some((a) => view.file.find((f) => f.key === a.fileKey)?.code === "C1")) break;
    await settle((await ok<{ batch: Batch }>(await api.put(`/api/v1/imports/batches/${id}/boq-pairs`, { data: { pairs } }), "Confirming the pairs")).batch, "validating");
  }
  const done = await settle(await ok<Batch>(await api.post(`/api/v1/imports/batches/${id}/commit`, { data: {} }), `Importing ${name}`), "committing");
  if (done.status !== "committed") throw new Error(`${name} was not imported: ${done.status}`);
}

export type ImportState = "M1" | "M1c" | "M2";

/**
 * Makes the sample company and builds `state` for its project manager, off camera; returns the project id and its
 * import's id. Run once per recording.
 */
export async function buildImportState(state: ImportState): Promise<{ projectId: string; importId: string }> {
  createCompany();
  const api = await apiAs(PEOPLE.projectManager);
  try {
    const made = await importProject(api, TAMARIND);
    if (state !== "M1") await ok(await api.put(`/api/v1/projects/${made.projectId}/customer`, { data: { newCustomerName: TAMARIND.customer } }), "Setting the customer");
    if (state === "M2") await importContractBoq(api, made.projectId);
    return made;
  } finally {
    await api.dispose();
  }
}

/** The road of playlist 8: invented, 10 kilometres, for an invented employer. */
export const ROAD = {
  name: "Hosakere Bypass, km 0 to 10",
  code: "HKB-01",
  city: "Hassan",
  customer: "Vrishabha Expressways Pvt Ltd",
  lengthKm: 10,
} as const;

/** The road BOQ sample under a name a customer would give it, its title naming this road. */
export async function roadBoqFile() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(FILES, "sample-road-boq.xlsx"));
  const sheet = wb.worksheets[0]!;
  sheet.eachRow((row) =>
    row.eachCell((cell) => {
      if (typeof cell.value === "string" && cell.value.startsWith("BILL OF QUANTITIES")) cell.value = "BILL OF QUANTITIES - HOSAKERE BYPASS, KM 0 TO 10";
    }),
  );
  const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), "Hosakere Bypass BOQ Rev 1.xlsx");
  await wb.xlsx.writeFile(file);
  return file;
}

/** The road centreline sample under a name a customer would give it, its document named for this road. */
export async function roadAlignmentFile() {
  const kml = (await readFile(path.join(FILES, "road-centreline.kml"), "utf8")).replace("<name>E2E road centreline</name>", "<name>Hosakere Bypass</name>");
  const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), "Hosakere Bypass centreline.kml");
  await writeFile(file, kml);
  return file;
}

export const ROAD_STATES = ["R0", "R1", "R1b", "R2", "R2p"] as const;
export type RoadState = (typeof ROAD_STATES)[number];

/** Progress of video 8.3's ranges, as R2p records them for 8.4: chainage in metres, each side. */
const R2P_RANGES: { from: number; to: number; side: "lhs" | "rhs" | "both"; action?: "remove"; note?: string }[] = [
  { from: 0, to: 1000, side: "lhs" },
  { from: 0, to: 1000, side: "rhs" },
  { from: 500, to: 1000, side: "both", action: "remove", note: "Failed density test" },
  { from: 2000, to: 3000, side: "both" },
  { from: 3000, to: 4200, side: "lhs" },
];

const ROAD_STEPS: Record<RoadState, (api: APIRequestContext, projectId: string) => Promise<void>> = {
  R0: async () => {},
  async R1(api, projectId) {
    const pkg = (await locationsOf(api, projectId)).find((n) => n.nodeType === "package")!;
    await ok(await api.post(`/api/v1/projects/${projectId}/locations/${pkg.id}/split`, { data: { childType: "stretch", lengthM: 2500 } }), "Splitting the package");
    await ok(await api.post(`/api/v1/projects/${projectId}/locations`, { data: { parentId: pkg.id, nodeType: "structure", name: "Box culvert", fromChainage: 3850, toChainage: 3850 } }), "Adding the culvert");
  },
  async R1b(api, projectId) {
    await importFile(api, projectId, "boq_item", await roadBoqFile());
  },
  async R2(api, projectId) {
    const pkg = (await locationsOf(api, projectId)).find((n) => n.nodeType === "package")!;
    const wmm = (await boqOf(api, projectId)).find((i) => i.code === "B2")!;
    await ok(await api.post(`/api/v1/projects/${projectId}/allocations/distribute`, { data: { boqItemId: wmm.id, parentNodeId: pkg.id, nodeType: "stretch", layer: "wmm" } }), "Spreading the WMM");
  },
  async R2p(api, projectId) {
    const wmm = (await boqOf(api, projectId)).find((i) => i.code === "B2")!;
    const workDate = isoDay(todayUtc() - DAY_MS);
    for (const r of R2P_RANGES) {
      await ok(
        await api.post(`/api/v1/projects/${projectId}/progress-entries`, {
          data: { mode: "range", workDate, boqItemId: wmm.id, layer: "wmm", fromChainage: r.from, toChainage: r.to, side: r.side, action: r.action ?? "add", ...(r.note ? { note: r.note } : {}) },
        }),
        `Recording ${r.from} to ${r.to}`,
      );
    }
  },
};

/** Makes the sample company and builds the road `state` for its project manager, off camera; returns the project id. */
export async function buildRoadState(state: RoadState): Promise<string> {
  createCompany();
  const api = await apiAs(PEOPLE.projectManager);
  try {
    const created = await ok<{ id: string }>(
      await api.post("/api/v1/projects", { data: { code: ROAD.code, name: ROAD.name, vertical: "road", city: ROAD.city, newCustomerName: ROAD.customer, lengthM: ROAD.lengthKm * 1000 } }),
      "Creating the road",
    );
    for (const s of ROAD_STATES.slice(1, ROAD_STATES.indexOf(state) + 1)) await ROAD_STEPS[s](api, created.id);
    return created.id;
  } finally {
    await api.dispose();
  }
}
