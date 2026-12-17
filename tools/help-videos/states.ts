/**
 * Start states of the help videos (docs/video-series.md, section 4, "Start states"), built off camera through the API
 * of the video stack, for the sample company of sample-company.ts. Each state is the one before it plus one step of
 * playlist 3, so a video sets up its own start with one call, such as `await buildState(page, "B3")`:
 *
 * - B0: a new empty building project, "Neelvana Residency", for the sample customer.
 * - B1: B0 plus the location tree: Main site, Block A, Tower 1, Floor 1 to Floor 5.
 * - B2: B1 plus the BOQ imported from the building BOQ sample.
 * - B2c: B2 plus a category on each structure, masonry and finishes item (the start of video 3.5).
 * - B3: B2c plus every item assigned to locations.
 * - B4: B3 plus the schedule imported from the building schedule sample, its work linked by the file.
 * - B5: B4 plus the contract baseline frozen.
 * - B6: B5 plus the BOQ submitted by the project manager and approved by the director.
 * - B7: B6 plus the site engineer on the project, the progress of video 5.1 at Floor 1 with a photo, and three
 *   observations from a camera AI system, sent through the public API with an API key the director made.
 * - B7m: B7 plus measurement M-001 of video 5.4, recorded and submitted for checking by the site engineer.
 * - B8: B7m plus M-001 approved by the project manager, and payment terms with 5 percent retention.
 * - B9: B8 plus running bill 1, made and submitted for approval by the project manager.
 *
 * The project manager builds every state, as on screen; the director approves in B6. Only the sample files in
 * docs/guides/files are used, under names a customer would give them, never anything from docs/samples.
 */
import { type APIRequestContext, expect, type Page, request, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { addPerson, createCompany, PEOPLE, type Person } from "./sample-company";

const FILES = path.join(__dirname, "../../docs/guides/files");

/**
 * Dates. The API takes "today" from the real clock (the schedule's data date, a baseline's freeze date), so the
 * videos of playlist 3 are recorded on the real day, with the browser clock fixed at 10:30 that day in India, and the
 * sample schedule is moved by whole weeks so its first activity always starts 8 to 14 days before today: the screens
 * read the same on any day (the same weekdays, one activity just late and the rest pushed by it), only the dates move.
 * Narration never reads a date or a count of days.
 */
const DAY_MS = 86_400_000;
/** The first day of the sample schedule as written, a Tuesday. */
const SAMPLE_START = Date.UTC(2026, 8, 1);
const todayUtc = () => Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}T00:00:00Z`);
/** Days the sample schedule moves by, a whole number of weeks. */
export const planShiftDays = () => 7 * Math.floor((todayUtc() - 8 * DAY_MS - SAMPLE_START) / (7 * DAY_MS));
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shifted = (iso: string) => isoDay(Date.parse(`${iso}T00:00:00Z`) + planShiftDays() * DAY_MS);

/** 10:30 in India on the recording day. */
export const recordingTime = () => new Date(`${isoDay(todayUtc())}T10:30:00+05:30`);

export const STATES = ["B0", "B1", "B2", "B2c", "B3", "B4", "B5", "B6", "B7", "B7m", "B8", "B9"] as const;
export type StartState = (typeof STATES)[number];

/** The project every building state is built on, and what video 3.1 types on screen; its dates follow the schedule's. */
export const project = () => ({
  code: "NR-T1",
  name: "Neelvana Residency",
  city: "Pune",
  startDate: shifted("2026-09-01"),
  endDate: shifted("2027-03-31"),
});

/**
 * The building schedule sample, under a name a customer would give it, with its dates moved by `planShiftDays`;
 * returns the path of the copy.
 */
export async function scheduleFile() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(FILES, "sample-building-schedule.xlsx"));
  const sheet = wb.worksheets[0]!;
  sheet.eachRow((row) => {
    for (const col of [3, 4]) {
      const cell = row.getCell(col);
      const m = typeof cell.value === "string" ? /^(\d\d)-(\d\d)-(\d{4})$/.exec(cell.value) : null;
      if (m) {
        const [d, mo, y] = shifted(`${m[3]}-${m[2]}-${m[1]}`).split("-").reverse();
        cell.value = `${d}-${mo}-${y}`;
      }
    }
  });
  const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), "Neelvana Residency programme Rev 1.xlsx");
  await wb.xlsx.writeFile(file);
  return file;
}

/** The building BOQ sample under a name a customer would give it; returns the path of the copy. */
export async function boqFile() {
  const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), "Neelvana Residency BOQ Rev 2.xlsx");
  await copyFile(path.join(FILES, "sample-building-boq.xlsx"), file);
  return file;
}

/** The categories of video 3.4: the earthwork items and the PCC stay without one. */
export const CATEGORIES: Record<string, string> = {
  "2.2": "structure",
  "2.3": "structure",
  "3.1": "masonry",
  "3.2": "masonry",
  "4.1": "finishes",
  "4.2": "finishes",
  "4.3": "finishes",
};

/** The items video 3.5 spreads over the floors of Tower 1; the rest is below-ground work, placed on Block A. */
export const FLOOR_ITEMS = Object.keys(CATEGORIES);

/** An API client signed in as `person` through the development SMS provider of the video stack, off camera. */
export async function apiAs(person: Person): Promise<APIRequestContext> {
  const baseURL = test.info().project.use.baseURL;
  const api = await request.newContext({ baseURL });
  const sent = await api.post("/api/v1/auth/otp/request", { data: { phone: person.phone } });
  expect(sent.ok(), "the sign-in code is sent").toBe(true);
  const { devCode } = (await sent.json()) as { devCode?: string };
  if (!devCode) throw new Error("The video stack did not return the sign-in code: it must use the development SMS provider");
  const verified = await api.post("/api/v1/auth/otp/verify", { data: { phone: person.phone, code: devCode } });
  expect(verified.ok(), "the code signs in").toBe(true);
  return api;
}

export async function ok<T>(res: Awaited<ReturnType<APIRequestContext["post"]>>, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what}: ${res.status()} ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

interface Batch {
  id: string;
  status: string;
  counts: Record<string, number>;
}

/** Uploads a file to the import engine, checks it with the suggested column matching and commits it, as the wizard does. */
export async function importFile(api: APIRequestContext, projectId: string, entity: string, file: string) {
  const buffer = await readFile(file);
  const name = path.basename(file);
  const analysis = await ok<{ batch: { id: string }; sheet: string; headerRow: number; mapping: Record<string, number> }>(
    await api.post(`/api/v1/projects/${projectId}/imports/${entity}`, { multipart: { file: { name, mimeType: "application/octet-stream", buffer } } }),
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
  const checked = await settle(await ok<Batch>(await api.post(`/api/v1/imports/batches/${id}/dry-run`, { data: { sheet: analysis.sheet, headerRow: analysis.headerRow, mapping: analysis.mapping } }), `Checking ${name}`), "validating");
  if (checked.counts.error) throw new Error(`${name} has rows with errors: ${JSON.stringify(checked.counts)}`);
  const done = await settle(await ok<Batch>(await api.post(`/api/v1/imports/batches/${id}/commit`, { data: {} }), `Importing ${name}`), "committing");
  if (done.status !== "committed") throw new Error(`${name} was not imported: ${done.status}`);
}

export interface BoqItem {
  id: string;
  code: string;
  quantity: string | null;
  isLeaf: boolean;
}
export interface LocationNode {
  id: string;
  name: string;
  nodeType: string;
}

export const boqOf = async (api: APIRequestContext, projectId: string) => ok<BoqItem[]>(await api.get(`/api/v1/projects/${projectId}/boq`), "Reading the BOQ");
export const locationsOf = async (api: APIRequestContext, projectId: string) => ok<LocationNode[]>(await api.get(`/api/v1/projects/${projectId}/locations`), "Reading the locations");

interface Allocation {
  id: string;
  locationNodeId: string;
  locationName: string;
  itemCode: string;
}

const allocationsOf = async (api: APIRequestContext, projectId: string) => ok<Allocation[]>(await api.get(`/api/v1/projects/${projectId}/allocations`), "Reading the allocations");
const allocationAt = (all: Allocation[], itemCode: string, location: string) => {
  const a = all.find((x) => x.itemCode === itemCode && x.locationName === location);
  if (!a) throw new Error(`No allocation of ${itemCode} at ${location}`);
  return a;
};

/** Today in India, as the API dates work. */
const todayIso = () => isoDay(todayUtc());

/**
 * The site photo of the progress videos (e2e/fixtures/site-photo.jpg), as a phone takes it this morning: its EXIF
 * time is moved to 9:35 today in place (the same number of bytes, so nothing else in the file moves), and it gets the
 * name a phone gives such a photo. The photo viewer shows that time, and the position the photo carries.
 */
export async function sitePhoto() {
  const day = todayIso();
  const buffer = Buffer.from((await readFile(path.join(__dirname, "../../e2e/fixtures/site-photo.jpg"))).toString("latin1").replace(/\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}/g, `${day.replaceAll("-", ":")} 09:35:12`), "latin1");
  const name = `IMG_${day.replaceAll("-", "")}_093512.jpg`;
  const file = path.join(await mkdtemp(path.join(tmpdir(), "help-video-")), name);
  await writeFile(file, buffer);
  return { file, name, buffer };
}

/** Attaches the site photo to progress entries, as the progress drawer uploads it. */
async function attachPhoto(api: APIRequestContext, projectId: string, entryIds: string[]) {
  const photo = await sitePhoto();
  const { uploads } = await ok<{ uploads: { mediaId: string; url: string; method: string; headers: Record<string, string> }[] }>(
    await api.post(`/api/v1/projects/${projectId}/media/uploads`, { data: { entityType: "progress_entry", entityIds: entryIds, files: [{ fileName: photo.name, size: photo.buffer.length, contentType: "image/jpeg" }] } }),
    "Asking to upload the photo",
  );
  const slot = uploads[0]!;
  const put = await fetch(slot.url, { method: slot.method, headers: slot.headers, body: photo.buffer });
  if (!put.ok) throw new Error(`Uploading the photo: storage answered ${put.status}`);
  await ok(await api.post(`/api/v1/projects/${projectId}/media/complete`, { data: { mediaIds: [slot.mediaId] } }), "Completing the photo upload");
}

/** What video 5.1 records at Floor 1: the slab concrete reached reinforcement, and 12.5 cubic metres of blockwork. */
export const FIRST_PROGRESS = { stageItem: "2.2", stage: "reinforcement", quantityItem: "3.1", quantity: 12.5 };

/**
 * When the camera saw the work: 9:15 this morning in India, before the recording clock's 10:30, or a few minutes ago
 * when the render runs earlier in the day.
 */
const capturedAt = () => new Date(Math.min(Date.parse(`${todayIso()}T09:15:00+05:30`), Date.now() - 5 * 60_000)).toISOString();

/**
 * The observations of video 5.3, as a camera AI system sends them through the public API with its key: the slab
 * further on than reported, the blockwork far further on than reported, and a low-confidence look at Floor 2.
 */
async function sendObservations(projectId: string, all: Allocation[]) {
  const director = await apiAs(PEOPLE.director);
  let key: string;
  try {
    key = (await ok<{ key: string }>(await director.post("/api/v1/api-keys", { data: { name: "Photon site cameras" } }), "Making the API key")).key;
  } finally {
    await director.dispose();
  }
  const camera = await request.newContext({ baseURL: test.info().project.use.baseURL, extraHTTPHeaders: { authorization: `Bearer ${key}` } });
  try {
    const send = async (n: number, itemCode: string, location: string, estimatedPercent: number, confidence: number, device: string) => {
      const a = allocationAt(all, itemCode, location);
      await ok(
        await camera.post("/api/v1/observations", {
          data: { idempotencyKey: `nr-cam-${n}`, projectId, locationNodeId: a.locationNodeId, allocationId: a.id, estimatedPercent, confidence, modelName: "Photon site camera", modelVersion: "2.3", captureDeviceId: device, capturedAt: capturedAt() },
        }),
        `Sending observation ${n}`,
      );
    };
    await send(1, "2.2", "Floor 1", 70, 0.92, "Tower 1 east camera");
    await send(2, "3.1", "Floor 1", 35, 0.86, "Tower 1 east camera");
    await send(3, "2.2", "Floor 2", 20, 0.58, "Tower 1 north camera");
  } finally {
    await camera.dispose();
  }
}

/** Measurement M-001 of video 5.4: the Floor 1 slab and its beams, less a stair opening. */
export const FIRST_MEASUREMENT = {
  itemCode: "2.2",
  location: "Floor 1",
  rows: [
    { description: "Slab", nos: "1", length: "10", breadth: "8", height: "0.15" },
    { description: "Beams", nos: "4", length: "8", breadth: "0.3", height: "0.45" },
    { description: "Stair opening", nos: "-1", length: "2", breadth: "1.5", height: "0.15" },
  ],
};

/** Variation V-001 of video 6.4: more tile flooring for the entrance lobby, and tile skirting as a new item. */
export const FIRST_VARIATION = {
  title: "Tile flooring in the entrance lobby",
  customerReference: "NDPL/NR/SI-021",
  itemCode: "4.3",
  quantityChange: "150",
  newItem: { name: "Vitrified tile skirting, 100 mm high", unit: "Rmt", quantity: "450", rate: "180", groupCode: "4" },
};

/**
 * Raises and submits V-001 as the project manager, as video 6.4 does on screen: the start of video 6.5 (B6 with V-001
 * submitted). Not a state of the chain, because the states after B6 go on without a variation.
 */
export async function submitFirstVariation(projectId: string) {
  const api = await apiAs(PEOPLE.projectManager);
  try {
    const v = FIRST_VARIATION;
    const items = await boqOf(api, projectId);
    const item = items.find((i) => i.code === v.itemCode)!;
    const group = items.find((i) => i.code === v.newItem.groupCode)!;
    const { groupCode: _g, ...newItem } = v.newItem;
    const made = await ok<{ id: string }>(
      await api.post(`/api/v1/projects/${projectId}/variations`, {
        data: {
          title: v.title,
          reason: "customer_instruction",
          customerReference: v.customerReference,
          lines: [
            { kind: "quantity", boqItemId: item.id, quantityChange: v.quantityChange },
            { kind: "new_item", parentItemId: group.id, ...newItem },
          ],
        },
      }),
      "Raising V-001",
    );
    await ok(await api.post(`/api/v1/projects/${projectId}/variations/${made.id}/submit`, { data: {} }), "Submitting V-001");
  } finally {
    await api.dispose();
  }
}

/** One step of the chain: what turns the state before into `state`. */
const STEPS: Record<StartState, (api: APIRequestContext, projectId: string) => Promise<void>> = {
  B0: async () => {},
  async B1(api, projectId) {
    const add = async (parentId: string | null, nodeType: string, name: string) =>
      (await ok<{ id: string }>(await api.post(`/api/v1/projects/${projectId}/locations`, { data: { parentId, nodeType, name } }), `Adding ${name}`)).id;
    const site = await add(null, "site", "Main site");
    const building = await add(site, "building", "Block A");
    const tower = await add(building, "tower", "Tower 1");
    const floor = await add(tower, "floor", "Floor 1");
    await ok(await api.post(`/api/v1/projects/${projectId}/locations/${floor}/duplicate`, { data: { times: 4 } }), "Duplicating Floor 1");
  },
  async B2(api, projectId) {
    await importFile(api, projectId, "boq_item", await boqFile());
  },
  async B2c(api, projectId) {
    for (const item of await boqOf(api, projectId)) {
      const category = CATEGORIES[item.code];
      if (category) await ok(await api.patch(`/api/v1/projects/${projectId}/boq/items/${item.id}`, { data: { category } }), `Setting the category of ${item.code}`);
    }
  },
  async B3(api, projectId) {
    const nodes = await locationsOf(api, projectId);
    const tower = nodes.find((n) => n.name === "Tower 1")!;
    const building = nodes.find((n) => n.name === "Block A")!;
    for (const item of (await boqOf(api, projectId)).filter((i) => i.isLeaf)) {
      if (FLOOR_ITEMS.includes(item.code)) {
        await ok(await api.post(`/api/v1/projects/${projectId}/allocations/distribute`, { data: { boqItemId: item.id, parentNodeId: tower.id, nodeType: "floor" } }), `Spreading ${item.code}`);
      } else {
        await ok(await api.post(`/api/v1/projects/${projectId}/allocations`, { data: { boqItemId: item.id, locationNodeId: building.id, quantity: Number(item.quantity) } }), `Assigning ${item.code}`);
      }
    }
  },
  async B4(api, projectId) {
    await importFile(api, projectId, "activity", await scheduleFile());
  },
  async B5(api, projectId) {
    await ok(await api.post(`/api/v1/projects/${projectId}/baselines`, { data: { name: "Contract baseline" } }), "Freezing the baseline");
  },
  async B6(api, projectId) {
    const submitted = await ok<{ id: string }>(await api.post(`/api/v1/projects/${projectId}/boq/submit`, { data: { note: "Contract BOQ, Rev 2." } }), "Submitting the BOQ");
    const director = await apiAs(PEOPLE.director);
    try {
      await ok(await director.post(`/api/v1/approvals/${submitted.id}/decision`, { data: { action: "approve", comment: "Checked against the contract." } }), "Approving the BOQ");
    } finally {
      await director.dispose();
    }
  },
  async B7(_api, projectId) {
    addPerson(PEOPLE.siteEngineer, [project().code]);
    const site = await apiAs(PEOPLE.siteEngineer);
    try {
      const all = await allocationsOf(site, projectId);
      const p = FIRST_PROGRESS;
      const { entries } = await ok<{ entries: { id: string }[] }>(
        await site.post(`/api/v1/projects/${projectId}/progress-entries`, {
          data: {
            mode: "allocations",
            workDate: todayIso(),
            entries: [
              { allocationId: allocationAt(all, p.stageItem, "Floor 1").id, stage: p.stage },
              { allocationId: allocationAt(all, p.quantityItem, "Floor 1").id, quantity: p.quantity },
            ],
          },
        }),
        "Recording progress at Floor 1",
      );
      await attachPhoto(site, projectId, entries.map((e) => e.id));
      await sendObservations(projectId, all);
    } finally {
      await site.dispose();
    }
  },
  async B7m(_api, projectId) {
    const site = await apiAs(PEOPLE.siteEngineer);
    try {
      const m = FIRST_MEASUREMENT;
      const allocation = allocationAt(await allocationsOf(site, projectId), m.itemCode, m.location);
      const made = await ok<{ id: string }>(await site.post(`/api/v1/projects/${projectId}/measurements`, { data: { allocationId: allocation.id, measuredOn: todayIso(), rows: m.rows } }), "Recording M-001");
      await ok(await site.post(`/api/v1/projects/${projectId}/measurements/${made.id}/submit`, { data: {} }), "Submitting M-001");
    } finally {
      await site.dispose();
    }
  },
  async B8(api, projectId) {
    const approvals = await ok<{ id: string; recordType: string; status: string }[]>(await api.get(`/api/v1/projects/${projectId}/approvals`), "Reading the approvals");
    const waiting = approvals.find((a) => a.recordType === "measurement" && a.status === "pending");
    if (!waiting) throw new Error(`No measurement waits for the project manager: ${JSON.stringify(approvals).slice(0, 300)}`);
    await ok(await api.post(`/api/v1/approvals/${waiting.id}/decision`, { data: { action: "approve", comment: "Checked on site." } }), "Approving M-001");
    await ok(
      await api.put(`/api/v1/projects/${projectId}/payment-terms`, {
        data: { certificationDays: 14, creditDays: 30, retentionPercent: "5", retentionRelease: [{ percent: "50", event: "completion" }, { percent: "50", event: "defect_liability_end" }], defectLiabilityMonths: 12, advanceAmount: "0", advanceRecoveryPercent: "0" },
      }),
      "Setting the payment terms",
    );
  },
  async B9(api, projectId) {
    const bill = await ok<{ id: string }>(await api.post(`/api/v1/projects/${projectId}/bills`, { data: { billDate: todayIso() } }), "Making running bill 1");
    await ok(await api.post(`/api/v1/projects/${projectId}/bills/${bill.id}/submit`, { data: {} }), "Submitting running bill 1");
  },
};

/**
 * Makes the sample company and builds `state` for its project manager, off camera; returns the project id. Run once
 * per recording: the video stack starts from a fresh database.
 */
export async function buildState(state: StartState): Promise<string> {
  createCompany();
  const api = await apiAs(PEOPLE.projectManager);
  try {
    const created = await ok<{ id: string }>(
      await api.post("/api/v1/projects", { data: { ...project(), vertical: "building", newCustomerName: PEOPLE.customer } }),
      "Creating the project",
    );
    for (const s of STATES.slice(1, STATES.indexOf(state) + 1)) await STEPS[s](api, created.id);
    return created.id;
  } finally {
    await api.dispose();
  }
}

/** Fixes the browser clock at 10:30 on the recording day; call before the page loads the app. */
export const fixClock = (page: Page) => page.clock.setFixedTime(recordingTime());
