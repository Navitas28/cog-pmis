import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { AUTH_CONFIG, type AuthConfig, authConfigFromEnv } from "../src/auth/auth-config";
import type { QueueOptions } from "pg-boss";
import { OTP_QUEUE_OPTIONS } from "../src/auth/sms/otp-delivery";
import { SMS_SENDER, type SmsSender } from "../src/auth/sms/sms-sender";
import { DEMO_PASSWORD, demoUser } from "../src/db/seed/users";
import { JobsService } from "../src/jobs/jobs.service";
import { configureApp } from "../src/main";
import { systemRoleRows } from "../src/roles/access";

/**
 * The whole API on the test database. `sms` replaces the SMS adapter, which is the development one otherwise
 * (vitest.config.mts); `auth` overrides sign-in settings, such as DEMO_LOGIN_CODES, which is on otherwise;
 * `otpQueue` replaces the retry policy of the one-time code job queue.
 */
export async function createTestApp(options: { sms?: SmsSender; auth?: Partial<AuthConfig>; otpQueue?: QueueOptions } = {}): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.otpQueue) builder.overrideProvider(OTP_QUEUE_OPTIONS).useValue(options.otpQueue);
  if (options.sms) builder.overrideProvider(SMS_SENDER).useValue(options.sms);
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
