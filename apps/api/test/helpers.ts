import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { Llm } from "../src/assistant/llm/llm";
import { AUTH_CONFIG, type AuthConfig, authConfigFromEnv } from "../src/auth/auth-config";
import type { QueueOptions } from "pg-boss";
import { OTP_QUEUE_OPTIONS } from "../src/auth/sms/otp-delivery";
import { SMS_SENDER, type SmsSender } from "../src/auth/sms/sms-sender";
import { DEMO_PASSWORD, demoUser } from "../src/db/seed/users";
import { IMPORT_QUEUE_OPTIONS } from "../src/imports/imports.service";
import { GstLookupClient } from "../src/gst/gst-lookup.client";
import type { GuideLibrary } from "../src/help/guides";
import { GUIDE_LIBRARY } from "../src/help/help.service";
import { CadConverter } from "../src/design/cad/cad-converter.port";
import { JobsService } from "../src/jobs/jobs.service";
import { configureApp } from "../src/main";
import { systemRoleRows } from "../src/roles/access";
import { todayIn } from "../src/common/dates";

/** The timezone of every test project (the column default). */
export const SITE_TIMEZONE = "Asia/Kolkata";
/** Today at the site, as the API reads it: never the UTC date, which is a day behind from 00:00 to 05:30 IST. */
export const siteToday = () => todayIn(SITE_TIMEZONE);
/** The site day `n` days from today (negative for earlier). */
export const siteDay = (n: number) => new Date(Date.parse(`${siteToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The whole API on the test database. `sms` replaces the SMS adapter, which is the development one otherwise
 * (vitest.config.mts); `auth` overrides sign-in settings, such as DEMO_LOGIN_CODES, which is on otherwise;
 * `otpQueue` and `importQueue` replace the retry policies of the one-time code and import job queues; `guides`
 * replaces the tester guides read from docs/guides; `cad` replaces the CAD converter (ADR 0037); `gstLookup` replaces
 * the GSTIN lookup, which calls the provider otherwise (tests never do); `llm` is the assistant's language model, which
 * is not set up otherwise (ADR 0044).
 */
export async function createTestApp(
  options: { sms?: SmsSender; auth?: Partial<AuthConfig>; otpQueue?: QueueOptions; importQueue?: QueueOptions; guides?: GuideLibrary; cad?: CadConverter; gstLookup?: Pick<GstLookupClient, "configured" | "lookup">; llm?: Llm } = {},
): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.otpQueue) builder.overrideProvider(OTP_QUEUE_OPTIONS).useValue(options.otpQueue);
  if (options.importQueue) builder.overrideProvider(IMPORT_QUEUE_OPTIONS).useValue(options.importQueue);
  if (options.sms) builder.overrideProvider(SMS_SENDER).useValue(options.sms);
  // The default is a lookup that is not set up, so no test reaches the provider even when a key is in the environment.
  builder.overrideProvider(GstLookupClient).useValue(options.gstLookup ?? { configured: false, lookup: async () => { throw new Error("not set up"); } });
  if (options.llm) builder.overrideProvider(Llm).useValue(options.llm);
  if (options.guides) builder.overrideProvider(GUIDE_LIBRARY).useValue(options.guides);
  if (options.cad) builder.overrideProvider(CadConverter).useValue(options.cad);
  if (options.auth) builder.overrideProvider(AUTH_CONFIG).useValue({ ...authConfigFromEnv(process.env), ...options.auth });
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await configureApp(app);
  await app.init();
  return app;
}

/**
 * Logs in a demo user the way they would (ADR 0016) and returns a supertest agent that keeps the session cookie:
 * a one-time code to their phone, read from the response because demo tenants never get a real SMS,
 * or email and password for a user without a phone (an admin).
 */
export async function loginAs(app: INestApplication, email: string) {
  const user = demoUser(email);
  const agent = request.agent(app.getHttpServer());
  if (!user.phone) {
    const res = await agent.post("/api/v1/auth/login").send({ email, password: DEMO_PASSWORD });
    if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    return agent;
  }
  const sent = await agent.post("/api/v1/auth/otp/request").send({ phone: user.phone });
  if (sent.status !== 200 || !sent.body.devCode) throw new Error(`No code for ${email}: ${sent.status} ${JSON.stringify(sent.body)}`);
  const res = await agent.post("/api/v1/auth/otp/verify").send({ phone: user.phone, code: sent.body.devCode });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

/** Gives a tenant created by a test the three system roles, as the seed and the roles migration do (ADR 0019). */
export async function addSystemRoles(db: { query: (sql: string, params: unknown[]) => Promise<unknown> }, tenantId: string) {
  for (const r of systemRoleRows(tenantId)) {
    await db.query(`insert into roles (tenant_id, key, system, all_projects, permissions, fields) values ($1, $2, true, $3, $4, $5)`, [
      r.tenantId,
      r.key,
      r.allProjects,
      JSON.stringify(r.permissions),
      JSON.stringify(r.fields),
    ]);
  }
}

/**
 * Runs every queued background job to completion (ADR 0020), including jobs those jobs send, and returns how many ran
 * and failed. Retries waiting out a delay are not run.
 */
export function drainJobs(app: INestApplication) {
  return app.get(JobsService).drain();
}

type Agent = Awaited<ReturnType<typeof loginAs>>;

/**
 * Uploads a file to the import engine (ADR 0021) and runs its dry run with the suggested mapping, as the import
 * wizard does. `url` is the upload path, with or without "/api/v1". Returns the analysis, the checked batch and its rows.
 */
export async function dryRunImport(agent: Agent, url: string, file: Buffer, fileName = "import.xlsx") {
  const up = await agent.post(url.startsWith("/api/") ? url : `/api/v1${url}`).attach("file", file, fileName);
  if (up.status !== 201) throw new Error(`Upload failed: ${up.status} ${JSON.stringify(up.body)}`);
  const analysis = up.body;
  const res = await agent.post(`/api/v1/imports/batches/${analysis.batch.id}/dry-run`).send({ sheet: analysis.sheet, headerRow: analysis.headerRow, mapping: analysis.mapping });
  if (res.status !== 200) throw new Error(`Dry run failed: ${res.status} ${JSON.stringify(res.body)}`);
  const rows = (await agent.get(`/api/v1/imports/batches/${analysis.batch.id}/rows?limit=500`)).body.rows as { rowNumber: number; action: string; businessKey: string; values: Record<string, unknown>; before: Record<string, unknown> | null; issues: { field: string; column: number | null; message: string }[] }[];
  return { analysis, batch: res.body, rows, id: analysis.batch.id as string };
}

/**
 * Uploads, checks and commits a file through the import engine with the suggested mapping; returns the committed
 * batch. A row with errors fails the test, so a file that stops importing cleanly is noticed.
 */
export async function importThroughEngine(agent: Agent, url: string, file: Buffer, fileName = "import.xlsx") {
  const { id, batch, rows } = await dryRunImport(agent, url, file, fileName);
  if (batch.counts.error) throw new Error(`Rows with errors: ${JSON.stringify(rows.filter((r) => r.action === "error").map((r) => [r.rowNumber, r.issues]))}`);
  const res = await agent.post(`/api/v1/imports/batches/${id}/commit`);
  if (res.status !== 200 || res.body.status !== "committed") throw new Error(`Commit failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/**
 * Imports a file through the import engine the way the wizard does (ADR 0021): upload, dry run with the suggested
 * mapping (or `mapping` given the suggestion), then commit unless `commit` is false. Large files run as background
 * jobs, drained here. Returns the analysis, the batch after its dry run and the batch at the end.
 */
export async function importViaEngine(
  app: INestApplication,
  agent: Agent,
  path: string,
  file: Buffer,
  opts: { fileName?: string; mapping?: (suggested: Record<string, number>) => Record<string, number>; commit?: boolean } = {},
) {
  const up = await agent.post(`/api/v1${path}`).attach("file", file, opts.fileName ?? "import.xlsx");
  if (up.status !== 201) throw new Error(`Upload failed: ${up.status} ${JSON.stringify(up.body)}`);
  const analysis = up.body;
  const id = analysis.batch.id as string;
  const mapping = opts.mapping ? opts.mapping(analysis.mapping) : analysis.mapping;
  const dry = await agent.post(`/api/v1/imports/batches/${id}/dry-run`).send({ sheet: analysis.sheet, headerRow: analysis.headerRow, mapping });
  if (dry.status !== 200) throw new Error(`Dry run failed: ${dry.status} ${JSON.stringify(dry.body)}`);
  let checked = dry.body;
  if (checked.status === "validating") {
    await drainJobs(app);
    checked = (await agent.get(`/api/v1/imports/batches/${id}`)).body;
  }
  if (opts.commit === false) return { id, analysis, checked, batch: checked };
  const done = await agent.post(`/api/v1/imports/batches/${id}/commit`);
  if (done.status !== 200) throw new Error(`Commit failed: ${done.status} ${JSON.stringify(done.body)}`);
  let batch = done.body;
  if (batch.status === "committing") {
    await drainJobs(app);
    batch = (await agent.get(`/api/v1/imports/batches/${id}`)).body;
  }
  if (batch.status !== "committed") throw new Error(`Import not saved: ${JSON.stringify(batch)}`);
  return { id, analysis, checked, batch };
}

/** Imports a BOQ file into a project through the import engine. */
export const importBoq = (app: INestApplication, agent: Agent, projectId: string, file: Buffer, opts: Parameters<typeof importViaEngine>[4] = {}) =>
  importViaEngine(app, agent, `/projects/${projectId}/imports/boq_item`, file, { fileName: "boq.xlsx", ...opts });
