/**
 * The sample company of the help videos: invented, not a demo company (no demo tools, no on-screen sign-in codes) and
 * not a test company (no tester "?" buttons). It is made off camera on the video stack with the same code as
 * `npm run tenant:create` and `npm run user:create`, so the seed and the end-to-end tests stay as they are.
 *
 * Every name is invented. People sign in off camera; their email (on the reserved example.com domain) and phone never
 * show, and the signed-in person's name is shown as "You" (docs/video-series.md, section 8).
 */
import { expect, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import path from "node:path";

const ROOT = path.join(__dirname, "../..");

export interface Person {
  name: string;
  email: string;
  phone: string;
  role: "admin" | "project_manager" | "site_engineer";
}

export const COMPANY = { code: "tarangini", name: "Tarangini Buildtech Pvt Ltd" };

export const PEOPLE = {
  director: { name: "Arjun Malhotra", email: "arjun.malhotra@example.com", phone: "+919000000141", role: "admin" },
  projectManager: { name: "Ritika Deshpande", email: "ritika.deshpande@example.com", phone: "+919000000142", role: "project_manager" },
  /** A customer party, made with the first project. */
  customer: "Neelvana Developers Pvt Ltd",
} as const satisfies Record<string, Person | string>;

/** The video stack's own database; never Supabase, never the development database. */
function videoDatabaseUrl() {
  const name = process.env.E2E_DATABASE ?? "pmis_videos_e2e";
  if (!name.endsWith("_e2e")) throw new Error(`The sample company is made only on an end-to-end database (*_e2e), not ${name}`);
  return `postgres://pmis:pmis@localhost:5440/${name}`;
}

function runApiScript(script: string, args: string[]) {
  const run = spawnSync(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), script, ...args], {
    cwd: path.join(ROOT, "apps/api"),
    // Only what the scripts need: the database of the video stack, never the repo-root .env's.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: videoDatabaseUrl() },
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`${script} failed: ${run.stderr || run.stdout}`);
}

/** Makes the company with its director, and its project manager. Once per stack: the stack starts from a fresh database. */
export function createCompany() {
  const d = PEOPLE.director;
  runApiScript("src/db/create-tenant.ts", ["--code", COMPANY.code, "--name", COMPANY.name, "--admin-name", d.name, "--admin-email", d.email, "--admin-phone", d.phone]);
  const pm = PEOPLE.projectManager;
  runApiScript("src/db/create-user.ts", ["--company", COMPANY.code, "--role", pm.role, "--name", pm.name, "--email", pm.email, "--phone", pm.phone]);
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
