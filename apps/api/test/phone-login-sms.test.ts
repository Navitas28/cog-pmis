import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OtpDelivery } from "../src/auth/sms/otp-delivery";
import type { SmsSender } from "../src/auth/sms/sms-sender";
import { addSystemRoles, createTestApp } from "./helpers";

/** A tenant that is not a demo tenant, with one person who has a phone; returns the tenant id. */
async function realTenant(db: Client, code: string, phone: string) {
  const tenantId = (await db.query(`insert into tenants (code, name) values ($1, $2) returning id`, [code, `${code} Builders`])).rows[0].id as string;
  await addSystemRoles(db, tenantId);
  const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, $2, $3, 'Real Engineer') returning id`, [tenantId, `eng@${code}.test`, phone])).rows[0].id;
  await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'site_engineer')`, [tenantId, identity]);
  return tenantId;
}

/** Tenants that are not demo tenants get a real SMS through the adapter, and the code never comes back. */
describe("phone login with an SMS provider", () => {
  let app: INestApplication;
  let db: Client;
  let delivery: OtpDelivery;
  const outbox: { phone: string; code: string }[] = [];
  let attempts = 0;
  /** Sends that fail before one succeeds. */
  let failures = 0;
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
        throw new Error("provider down");
      }
      outbox.push({ phone, code });
    },
  };
  const ask = (phone: string) => request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone });
  const age = (phone: string) => db.query(`update otp_challenges set created_at = created_at - interval '31 seconds' where phone = $1`, [phone]);

  beforeAll(async () => {
    app = await createTestApp({ sms });
    delivery = app.get(OtpDelivery);
    delivery.retryDelaysMs = [20, 20];
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await realTenant(db, "phone-real", "+918000000101");
  });
  beforeEach(() => {
    outbox.length = 0;
    attempts = 0;
    failures = 0;
    gate = null;
  });
  afterAll(async () => {
    await delivery.idle();
    await db.query(`delete from otp_challenges where phone like '+9180000001%'`);
    await db.end();
    await app.close();
  });

  it("sends the code by SMS and does not return it", async () => {
    const res = await ask("+918000000101").expect(200);
    expect(res.body.devCode).toBeUndefined();
    await delivery.idle();
    expect(outbox).toEqual([{ phone: "+918000000101", code: expect.stringMatching(/^\d{6}$/) }]);
    const me = await request(app.getHttpServer()).post("/api/v1/auth/otp/verify").send({ phone: "+918000000101", code: outbox[0]!.code }).expect(200);
    expect(me.body.tenant.code).toBe("phone-real");
  });

  it("answers before the provider does, so a slow provider does not tell who has an account", async () => {
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const res = await ask("+918000000101").expect(200);
    expect(res.body).toEqual({ phone: "+918000000101", expiresInSeconds: 300, resendAfterSeconds: 30 });
    expect(attempts).toBe(1);
    expect(outbox).toHaveLength(0);
    open();
    await delivery.idle();
    expect(outbox).toHaveLength(1);
    await age("+918000000101");
  });

  it("answers the same for a registered and an unregistered number, even when the provider fails", async () => {
    failures = 99;
    const registered = await ask("+918000000101");
    const unregistered = await ask("+918000000199");
    await delivery.idle();
    for (const res of [registered, unregistered]) expect(res.status).toBe(200);
    const { phone: _a, ...a } = registered.body as Record<string, unknown>;
    const { phone: _b, ...b } = unregistered.body as Record<string, unknown>;
    expect(a).toEqual(b);
    expect(Object.keys(registered.headers).sort()).toEqual(Object.keys(unregistered.headers).sort());
    // The registered number was tried three times and nothing was delivered; the other was never tried.
    expect(attempts).toBe(3);
    expect(outbox).toHaveLength(0);
    // The challenge stays, so the next request waits like any other number would.
    for (const phone of ["+918000000101", "+918000000199"]) expect((await ask(phone).expect(429)).body.reason).toBe("rate_limited");
    await age("+918000000101");
    await age("+918000000199");
  });

  it("retries a failed send in the background, and the retried code signs in", async () => {
    failures = 1;
    await ask("+918000000101").expect(200);
    await delivery.idle();
    expect(attempts).toBe(2);
    expect(outbox).toHaveLength(1);
    await request(app.getHttpServer()).post("/api/v1/auth/otp/verify").send({ phone: "+918000000101", code: outbox[0]!.code }).expect(200);
  });

  it("stops retrying once the code can no longer be used", async () => {
    failures = 99;
    delivery.retryDelaysMs = [200];
    await ask("+918000000101").expect(200);
    // The code expires before the retry is due.
    await db.query(`update otp_challenges set expires_at = now() where phone = '+918000000101'`);
    await delivery.idle();
    delivery.retryDelaysMs = [20, 20];
    expect(attempts).toBe(1);
    await age("+918000000101");
  });
});
