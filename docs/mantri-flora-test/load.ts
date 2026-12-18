/**
 * Loads the "Mantri Flora (CAD test)" project into a RUNNING app through its public API, the way people would:
 * parties, a new project, locations, BOQ, allocations, schedule, a contract baseline, BOQ approval and weekly progress.
 *
 * Needs the API running with the demo tenant (`npm run dev`, database seeded) and the Excel files built:
 *   npx tsx docs/mantri-flora-test/build.ts
 *   npx tsx docs/mantri-flora-test/load.ts
 *
 * Environment: API_URL (default http://localhost:3101/api/v1).
 * Safe to run once per project code; it stops if the code MFT already exists.
 */
import fs from "node:fs";
import path from "node:path";

const API = process.env.API_URL ?? "http://localhost:3101/api/v1";
const DIR = __dirname;
const DAY = 86_400_000;

// Demo users of the seeded Navkar tenant (apps/api/src/db/seed/users.ts).
const USERS = {
  admin: "+919000000001",
  pm: "+919000000002",
  qs: "+919000000004",
};

class Session {
  cookie = "";
  constructor(readonly label: string) {}

  async call(method: string, url: string, body?: unknown, form?: FormData): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${API}${url}`, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) this.cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed };
  }

  async ok(method: string, url: string, body?: unknown, form?: FormData) {
    const r = await this.call(method, url, body, form);
    if (r.status >= 300) throw new Error(`${this.label} ${method} ${url} -> ${r.status} ${JSON.stringify(r.body).slice(0, 600)}`);
    return r.body;
  }
}

async function login(label: string, phone: string): Promise<Session> {
  const s = new Session(label);
  const sent = await s.ok("POST", "/auth/otp/request", { phone });
  if (!sent.devCode) throw new Error(`No code on screen for ${label}: is the API running with the demo tenant and PMIS_LOCAL_DEV=true?`);
  await s.ok("POST", "/auth/otp/verify", { phone, code: sent.devCode });
  return s;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Upload, check and commit one Excel file through the import engine, like the import wizard. */
async function importFile(s: Session, url: string, file: string) {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(path.join(DIR, file))]), file);
  const up = await s.ok("POST", url, undefined, form);
  const dry = await s.ok("POST", `/imports/batches/${up.batch.id}/dry-run`, { sheet: up.sheet, headerRow: up.headerRow, mapping: up.mapping });
  for (let i = 0; i < 60 && dry.status && dry.status !== "checked" && dry.status !== "ready"; i++) break;
  const counts = (await s.ok("GET", `/imports/batches/${up.batch.id}`)).counts ?? dry.counts;
  if (counts?.error) {
    const rows = (await s.ok("GET", `/imports/batches/${up.batch.id}/rows?action=error&limit=20`)).rows as any[];
    throw new Error(`${file}: ${counts.error} rows with errors\n` + rows.map((r) => `  row ${r.rowNumber}: ${r.issues.map((i: any) => `${i.field}: ${i.message}`).join("; ")}`).join("\n"));
  }
  let batch = await s.ok("POST", `/imports/batches/${up.batch.id}/commit`);
  for (let i = 0; i < 120 && batch.status !== "committed" && batch.status !== "failed"; i++) {
    await sleep(1000);
    batch = await s.ok("GET", `/imports/batches/${up.batch.id}`);
  }
  if (batch.status !== "committed") throw new Error(`${file}: import ended as ${batch.status}`);
  console.log(`  ${file}: ${JSON.stringify(batch.counts ?? {})}`);
  return batch;
}

async function main() {
  console.log("Signing in the demo users");
  const pm = await login("pm", USERS.pm);
  const qs = await login("qs", USERS.qs);
  const admin = await login("admin", USERS.admin);

  const projects = (await pm.ok("GET", "/projects")) as any[];
  const found = projects.find((p) => p.code === "MFT");
  let pid: string;
  if (found) {
    pid = found.id;
    console.log(`Project MFT already exists (${pid}): continuing with the steps it is still missing`);
  } else {
    console.log("1. Parties");
    let parties = (await pm.ok("GET", "/parties")) as any[];
    if (!parties.some((p) => p.name === "Horizon Realty Developers Pvt Ltd")) {
      await importFile(pm, "/imports/party", "01-parties.xlsx");
      parties = (await pm.ok("GET", "/parties")) as any[];
    }
    const customer = parties.find((p) => p.name === "Horizon Realty Developers Pvt Ltd");
    if (!customer) throw new Error("Customer party was not created");

    console.log("2. Project");
    const project = await pm.ok("POST", "/projects", {
      code: "MFT",
      name: "Mantri Flora (CAD test)",
      vertical: "building",
      customerPartyId: customer.id,
      city: "Bengaluru",
      startDate: "2026-06-01",
      endDate: "2027-10-12",
    });
    pid = project.id as string;
    console.log(`  created ${project.code} (${pid})`);
  }

  // The quantity surveyor submits the BOQ for approval later, so they need access to the project.
  const members = (await admin.ok("GET", "/members")) as any[];
  for (const email of ["qs@navkar.demo", "site@navkar.demo", "planner@navkar.demo"]) {
    const m = members.find((x) => x.email === email);
    if (!m) continue;
    const ids = Array.from(new Set([...(m.projectIds ?? []), pid]));
    const r = await admin.call("PUT", `/members/${m.membershipId ?? m.id}/projects`, { projectIds: ids });
    if (r.status >= 300) console.log(`  could not add ${email} to the project: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }

  const has = async (path: string) => {
    const b = await pm.ok("GET", `/projects/${pid}${path}`);
    const list = Array.isArray(b) ? b : (b.rows ?? b.items ?? b.activities ?? b.nodes ?? b.entries ?? []);
    return list.length > 0;
  };

  if (await has("/locations")) console.log("3. Locations: already there");
  else {
    console.log("3. Locations");
    await importFile(pm, `/projects/${pid}/imports/location_node`, "02-locations.xlsx");
  }
  if (await has("/boq")) console.log("4. BOQ: already there");
  else {
    console.log("4. BOQ");
    await importFile(pm, `/projects/${pid}/imports/boq_item`, "03-boq.xlsx");
  }
  if (await has("/allocations")) console.log("5. Allocations: already there");
  else {
    console.log("5. Allocations");
    await importFile(pm, `/projects/${pid}/imports/allocation`, "04-allocations.xlsx");
  }
  if (await has("/activities")) console.log("6. Schedule: already there");
  else {
    console.log("6. Schedule");
    await importFile(pm, `/projects/${pid}/imports/activity`, "05-schedule.xlsx");
  }

  const boqRows = (await pm.ok("GET", `/projects/${pid}/boq`)) as any;
  const boqList: any[] = Array.isArray(boqRows) ? boqRows : (boqRows.rows ?? boqRows.items ?? []);
  if (boqList.some((r) => r.status === "draft")) {
    console.log("7. BOQ approval (submitted by the quantity surveyor, approved by the project manager)");
    const submitted = await qs.ok("POST", `/projects/${pid}/boq/submit`, { note: "Rev 0 BOQ as per the signed contract" });
    const requestId = submitted.requestId ?? submitted.id ?? submitted.approvalRequestId;
    if (!requestId) throw new Error(`Could not find the approval request in ${JSON.stringify(submitted).slice(0, 300)}`);
    await pm.ok("POST", `/approvals/${requestId}/decision`, { action: "approve", comment: "Matches the contract" });
  } else console.log("7. BOQ approval: already done");

  if (await has("/baselines")) console.log("8. Contract baseline: already there");
  else {
    console.log("8. Contract baseline");
    await pm.ok("POST", `/projects/${pid}/baselines`, { name: "Contract baseline" });
  }

  const hasProgress = ((await pm.ok("GET", `/projects/${pid}/progress-entries?limit=1`)) as any[]).length > 0;
  if (hasProgress) console.log("9. Progress: already there");
  else {
    console.log("9. Weekly progress up to today");
    await loadProgress(pm, pid);
  }

  console.log("\nDone. Open the project Mantri Flora (CAD test) in the app as pm@navkar.demo.");
}

/** Weekly progress entries for every allocation of every activity that has started, running a little behind the plan. */
async function loadProgress(s: Session, pid: string) {
  const today = new Date(Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z"));
  const allocations = (await s.ok("GET", `/projects/${pid}/allocations`)) as any[];
  const activities = (await s.ok("GET", `/projects/${pid}/activities`)) as any[];
  const rows: any[] = Array.isArray(activities) ? activities : (activities.activities ?? activities.rows ?? []);
  if (!rows.length) throw new Error("No activities came back from the API");

  // The share of the plan the site delivers: foundations and Tower A structure on plan, later work a bit slower.
  const pace = (a: any) => (/foundation|excavation|raft|PCC/i.test(a.name) ? 1 : /Block A/.test(a.name) ? 0.95 : /Block B/.test(a.name) ? 0.9 : /Block C/.test(a.name) ? 0.85 : 0.8);

  const key = (code: string, loc: string) => `${code}|${loc}`;
  const byKey = new Map<string, any>();
  for (const a of allocations) byKey.set(key(a.itemCode, a.locationCode), a);
  const locCodeByName = new Map<string, string>();
  for (const a of allocations) locCodeByName.set(String(a.locationPath ?? a.locationName), a.locationCode);

  const posted = new Map<string, number>(); // allocation id -> quantity posted so far
  const start = new Date(Date.parse("2026-06-01T00:00:00Z"));
  let entriesTotal = 0;
  for (let d = new Date(start.getTime() + 6 * DAY); d < today; d = new Date(d.getTime() + 7 * DAY)) {
    const entries: { allocationId: string; quantity: number }[] = [];
    for (const act of rows) {
      const ps = act.plannedStart ?? act.baselineStart;
      const pf = act.plannedFinish ?? act.baselineFinish;
      if (!ps || !pf) continue;
      const as = Date.parse(ps);
      const af = Date.parse(pf);
      if (as > d.getTime()) continue;
      const frac = Math.min(1, (((d.getTime() - as) / DAY + 1) / ((af - as) / DAY + 1)) * pace(act));
      for (const al of activityAllocations(act, allocations)) {
        const target = Math.round(Number(al.quantity) * frac * 100) / 100;
        const done = posted.get(al.id) ?? 0;
        const share = target - done;
        if (share >= 0.01) {
          entries.push({ allocationId: al.id, quantity: Math.round(share * 100) / 100 });
          posted.set(al.id, done + Math.round(share * 100) / 100);
        }
      }
    }
    if (!entries.length) continue;
    for (let i = 0; i < entries.length; i += 400) {
      await s.ok("POST", `/projects/${pid}/progress-entries`, { mode: "allocations", workDate: d.toISOString().slice(0, 10), note: "Weekly progress", entries: entries.slice(i, i + 400) });
    }
    entriesTotal += entries.length;
  }
  console.log(`  ${entriesTotal} progress entries`);
  void byKey;
  void locCodeByName;
}

/**
 * The allocations an activity covers: its BOQ items at its location. The activity's location is a path such as
 * "Tower A > First floor" (a floor of a tower) or "Tower A" (everything inside the tower's own allocations).
 */
function activityAllocations(act: any, allocations: any[]): any[] {
  const items = String(act.linkItems ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const segs = String(act.linkLocation ?? "")
    .split(">")
    .map((x) => x.trim())
    .filter(Boolean);
  if (!items.length || !segs.length) return [];
  const codeOf = (name: string) => allocations.find((a) => a.locationName === name)?.locationCode as string | undefined;
  const root = codeOf(segs[0]!);
  if (!root) return [];
  return allocations.filter((a) => {
    if (!items.includes(a.itemCode)) return false;
    if (segs.length === 1) return a.locationCode === root || String(a.locationCode).startsWith(`${root}-`);
    return a.locationName === segs[1] && String(a.locationCode).startsWith(`${root}-`);
  });
}

main().catch((e) => {
  console.error("\nFAILED:", e.message ?? e);
  process.exit(1);
});
