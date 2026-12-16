/**
 * The sample company of the help videos: invented, not a demo company (no demo tools, no on-screen sign-in codes) and
 * not a test company (no tester "?" buttons). It is made off camera on the video stack with the same code as
 * `npm run tenant:create` and `npm run user:create`, so the seed and the end-to-end tests stay as they are.
 *
 * Two start states:
 * - `createCompany()`: the company with only its director and project manager, no projects (3.3 makes its own).
 * - `createRichCompany()`: the same company in full swing (rich-company-data.ts): a site engineer and a quantity
 *   surveyor too, and a building and a road project with months of history, built with the demo seed's builders under
 *   invented names. For every video that shows a working company: the Portfolio, an Overview, bills, approvals.
 *   Its data is dated from today, so such a video fixes the page clock with `fixClockToday`.
 *
 * Every name is invented (sample-people.ts). People sign in off camera; their email (on the reserved example.com
 * domain) and phone never show, and the signed-in person's name is shown as "You" (docs/video-series.md, section 8).
 */
import { expect, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { COMPANY, PEOPLE, type Person } from "./sample-people";

export { COMPANY, PEOPLE, type Person, RICH } from "./sample-people";

const ROOT = path.join(__dirname, "../..");

/** The video stack's own database; never Supabase, never the development database. */
function videoDatabaseUrl() {
  const name = process.env.E2E_DATABASE ?? "pmis_videos_e2e";
  if (!name.endsWith("_e2e")) throw new Error(`The sample company is made only on an end-to-end database (*_e2e), not ${name}`);
  return `postgres://pmis:pmis@localhost:5440/${name}`;
}

/** The video stack's bucket on the local S3 server (playwright.config.ts), for deleting the company's files. */
function videoStorageEnv() {
  const bucket = process.env.E2E_BUCKET ?? "pmis-files-videos-e2e";
  if (!bucket.endsWith("-e2e")) throw new Error(`The sample company is made only with an end-to-end bucket (*-e2e), not ${bucket}`);
  return { S3_ENDPOINT: "http://localhost:9010", S3_REGION: "us-east-1", S3_BUCKET: bucket, S3_ACCESS_KEY_ID: "pmis-dev-access", S3_SECRET_ACCESS_KEY: "pmis-dev-secret-not-for-production", S3_FORCE_PATH_STYLE: "true" };
}

function runApiScript(script: string, args: string[]) {
  const run = spawnSync(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), script, ...args], {
    cwd: path.join(ROOT, "apps/api"),
    // Only what the scripts need: the database and bucket of the video stack, never the repo-root .env's.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: videoDatabaseUrl(), ...videoStorageEnv() },
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`${script} failed: ${run.stderr || run.stdout}`);
}

/**
 * Makes the company with its director, and its project manager. A render starts its own stack from a fresh database;
 * against a stack that is already running (E2E_BASE_URL, for quick drafts), the company of the last take is deleted first.
 */
export function createCompany() {
  if (process.env.E2E_BASE_URL) {
    try {
      runApiScript("src/db/delete-tenant.ts", ["--code", COMPANY.code, "--yes"]);
    } catch (e) {
      if (!String(e).includes("there is no company")) throw e;
    }
  }
  const d = PEOPLE.director;
  runApiScript("src/db/create-tenant.ts", ["--code", COMPANY.code, "--name", COMPANY.name, "--admin-name", d.name, "--admin-email", d.email, "--admin-phone", d.phone]);
  const pm = PEOPLE.projectManager;
  runApiScript("src/db/create-user.ts", ["--company", COMPANY.code, "--role", pm.role, "--name", pm.name, "--email", pm.email, "--phone", pm.phone]);
}

/**
 * Adds `person` to the company made by `createCompany()`, with the rules of Company settings, Users, and puts them on
 * the projects with the given codes (the site engineer of playlist 5 joins the project of the building states).
 */
export function addPerson(person: Person, projectCodes: string[] = []) {
  runApiScript("src/db/create-user.ts", ["--company", COMPANY.code, "--role", person.role, "--name", person.name, "--email", person.email, "--phone", person.phone, ...projectCodes.flatMap((c) => ["--project", c])]);
}

/**
 * The rich sample company: `createCompany()`, then its people, parties and two projects with history
 * (rich-company-data.ts).
 */
export function createRichCompany() {
  createCompany();
  runApiScript(path.join(__dirname, "rich-company-data.ts"), []);
}

/**
 * Fixes the page clock at 10:30 in India on today's date. The rich sample company's history is dated from the day it
 * is built, so its screens must show the same today; the time of day stays the same on every render.
 */
export async function fixClockToday(page: Page) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  await page.clock.setFixedTime(new Date(`${today}T10:30:00+05:30`));
}

/**
 * Signs `person` in through the API, off camera: the development SMS provider of the stack returns the code instead
 * of sending it. The page shares the session cookie. The person's name is shown as "You" on every screen.
 */
export async function signInOffCamera(page: Page, person: Person) {
  const sent = await page.request.post("/api/v1/auth/otp/request", { data: { phone: person.phone } });
  expect(sent.ok(), "the sign-in code is sent").toBe(true);
  const { devCode } = (await sent.json()) as { devCode?: string };
  if (!devCode) throw new Error("The video stack did not return the sign-in code: it must use the development SMS provider");
  const verified = await page.request.post("/api/v1/auth/otp/verify", { data: { phone: person.phone, code: devCode } });
  expect(verified.ok(), "the code signs in").toBe(true);
  await page.route("**/api/v1/auth/me", async (route) => {
    const res = await route.fetch();
    const me = (await res.json()) as { identity?: { name?: string } };
    if (me.identity) me.identity.name = "You";
    await route.fulfill({ response: res, json: me });
  });
}
