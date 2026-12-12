import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OTP_QUEUE } from "../src/auth/sms/otp-delivery";
import type { SmsSender } from "../src/auth/sms/sms-sender";
import { JOBS_SCHEMA } from "../src/jobs/jobs-config";
import { addSystemRoles, createTestApp, drainJobs } from "./helpers";

/** A tenant that is not a demo tenant, with one person who has a phone; returns the tenant id. */
async function realTenant(db: Client, code: string, phone: string) {
  const tenantId = (await db.query(`insert into tenants (code, name) values ($1, $2) returning id`, [code, `${code} Builders`])).rows[0].id as string;
  await addSystemRoles(db, tenantId);
  const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, $2, $3, 'Real Engineer') returning id`, [tenantId, `eng@${code}.test`, phone])).rows[0].id;
  await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'site_engineer')`, [tenantId, identity]);
  return tenantId;
}

/**
 * Tenants that are not demo tenants get a real SMS through the adapter, and the code never comes back.
 * Codes are sent by background jobs (ADR 0016, ADR 0020); the tests run them with `drainJobs`, retries without a wait.
 */
describe("phone login with an SMS provider", () => {
  let app: INestApplication;
  let db: Client;
  const outbox: { phone: string; code: string }[] = [];
  let attempts = 0;
  /** Sends that fail before one succeeds. */
  let failures = 0;
  /** Runs when a send fails: something happens before the retry. */
  let onFailure: (() => Promise<void>) | null = null;
  /** While set, a send waits for it: the provider is slow. */
  let gate: Promise<void> | null = null;
  const sms: SmsSender = {
    name: "fake",
    showsCode: false,
    canSend: true,
    async sendOtp(phone, code) {
      attempts++;
      if (gate) await gate;
      if (failures > 0) {
        failures--;
        await onFailure?.();
        throw new Error("provider down");
      }
      outbox.push({ phone, code });
    },
  };
  const otpQueue = { retryLimit: 2, retryDelay: 0, retryBackoff: false };
  const start = () => createTestApp({ sms, otpQueue });
  const ask = (phone: string) => request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone });
  const verify = (phone: string, code: string) => request(app.getHttpServer()).post("/api/v1/auth/otp/verify").send({ phone, code });
  const age = (phone: string) => db.query(`update otp_challenges set created_at = created_at - interval '31 seconds' where phone = $1`, [phone]);
  /** The stored payloads of the code jobs for a phone's challenges, as text, newest first. */
  const storedJobs = async (phone: string) =>
    (
      await db.query<{ data: string }>(
        `select j.data::text as data from ${JOBS_SCHEMA}.job j join otp_challenges c on c.id::text = j.data->>'challengeId'
         where j.name = $1 and c.phone = $2 order by j.created_on desc`,
        [OTP_QUEUE, phone],
      )
    ).rows.map((r) => r.data);
  /** Every job row of the code queue, every column (payload, output of failed attempts), as text. */
  const allJobRows = async () => (await db.query<{ row: string }>(`select j::text as row from ${JOBS_SCHEMA}.job j where j.name = $1`, [OTP_QUEUE])).rows.map((r) => r.row);

  beforeAll(async () => {
    app = await start();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await realTenant(db, "phone-real", "+918000000101");
  });
  beforeEach(() => {
    outbox.length = 0;
    attempts = 0;
    failures = 0;
    onFailure = null;
    gate = null;
  });
  afterAll(async () => {
    // Settles what is left; after a failed restart test the app may be stopped, and that failure is the one to see.
    await drainJobs(app).catch(() => undefined);
    await db.query(`delete from otp_challenges where phone like '+9180000001%'`);
    await db.end();
    await app.close();
  });

  it("sends the code by SMS and does not return it", async () => {
    const res = await ask("+918000000101").expect(200);
    expect(res.body.devCode).toBeUndefined();
    await drainJobs(app);
    expect(outbox).toEqual([{ phone: "+918000000101", code: expect.stringMatching(/^\d{6}$/) }]);
    const me = await verify("+918000000101", outbox[0]!.code).expect(200);
    expect(me.body.tenant.code).toBe("phone-real");
  });

  it("keeps the code out of the jobs table: the payload holds the challenge id and the code sealed, not the phone", async () => {
    await ask("+918000000101").expect(200);
    await drainJobs(app);
    const { code } = outbox[0]!;
    const [stored] = await storedJobs("+918000000101");
    expect(Object.keys(JSON.parse(stored!)).sort()).toEqual(["challengeId", "sealedCode"]);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain("8000000101");
    // Nowhere in any job row of the queue either, failed attempts' output included.
    const rows = await allJobRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).not.toContain(code);
    await verify("+918000000101", code).expect(200);
  });

  it("answers before the provider does, so a slow provider does not tell who has an account", async () => {
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const res = await ask("+918000000101").expect(200);
    expect(res.body).toEqual({ phone: "+918000000101", expiresInSeconds: 300, resendAfterSeconds: 30 });
    expect(outbox).toHaveLength(0);
    const drained = drainJobs(app);
    open();
    await drained;
    expect(outbox).toHaveLength(1);
    await age("+918000000101");
  });

  it("answers the same for a registered and an unregistered number, even when the provider fails", async () => {
    failures = 99;
    const registered = await ask("+918000000101");
    const unregistered = await ask("+918000000199");
    await drainJobs(app);
    for (const res of [registered, unregistered]) expect(res.status).toBe(200);
    const { phone: _a, ...a } = registered.body as Record<string, unknown>;
    const { phone: _b, ...b } = unregistered.body as Record<string, unknown>;
    expect(a).toEqual(b);
    expect(Object.keys(registered.headers).sort()).toEqual(Object.keys(unregistered.headers).sort());
    // Both queued a job, so both answers did the same work.
    expect(await storedJobs("+918000000199")).toHaveLength(1);
    // The registered number was tried three times and nothing was delivered; the other was never tried.
    expect(attempts).toBe(3);
    expect(outbox).toHaveLength(0);
    // The challenge stays, so the next request waits like any other number would.
    for (const phone of ["+918000000101", "+918000000199"]) expect((await ask(phone).expect(429)).body.reason).toBe("rate_limited");
    await age("+918000000101");
    await age("+918000000199");
  });

  it("retries a failed send, and the retried code signs in", async () => {
    failures = 1;
    await ask("+918000000101").expect(200);
    await drainJobs(app);
    expect(attempts).toBe(2);
    expect(outbox).toHaveLength(1);
    await verify("+918000000101", outbox[0]!.code).expect(200);
  });

  it("stops retrying once the code has expired", async () => {
    failures = 99;
    onFailure = async () => void (await db.query(`update otp_challenges set expires_at = now() where phone = '+918000000101'`));
    await ask("+918000000101").expect(200);
    await drainJobs(app);
    expect(attempts).toBe(1);
    await age("+918000000101");
  });

  it("stops retrying once the code was used", async () => {
    failures = 99;
    onFailure = async () => void (await db.query(`update otp_challenges set consumed_at = now() where phone = '+918000000101'`));
    await ask("+918000000101").expect(200);
    await drainJobs(app);
    expect(attempts).toBe(1);
  });

  it("delivers a code queued before a restart once the API is back", async () => {
    // The API takes the request and stops before any worker runs the job.
    await app.close();
    process.env.JOBS_WORKERS = "false";
    try {
      app = await start();
      await ask("+918000000101").expect(200);
      await app.close();
    } finally {
      process.env.JOBS_WORKERS = "true";
    }
    expect(attempts).toBe(0);

    app = await start();
    await drainJobs(app);
    expect(outbox).toEqual([{ phone: "+918000000101", code: expect.stringMatching(/^\d{6}$/) }]);
    await verify("+918000000101", outbox[0]!.code).expect(200);
  });
});
