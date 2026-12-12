import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTH_CONFIG, type AuthConfig } from "../src/auth/auth-config";
import { UnconfiguredSmsSender } from "../src/auth/sms/sms-sender";
import { addSystemRoles, createTestApp } from "./helpers";

/** Without an SMS provider phone login is off, for every number alike; demo codes still work where turned on. */
describe("phone login without an SMS provider", () => {
  let app: INestApplication;
  let db: Client;
  let config: AuthConfig;
  const ask = (phone: string) => request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone });

  beforeAll(async () => {
    app = await createTestApp({ sms: new UnconfiguredSmsSender(), auth: { smsProvider: "none", demoLoginCodes: false } });
    config = app.get(AUTH_CONFIG);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const tenantId = (await db.query(`insert into tenants (code, name) values ('phone-nosms', 'No SMS Builders') returning id`)).rows[0].id as string;
    await addSystemRoles(db, tenantId);
    const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'eng@phone-nosms.test', '+918000000111', 'Real Engineer') returning id`, [tenantId])).rows[0].id;
    await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'site_engineer')`, [tenantId, identity]);
  });
  afterAll(async () => {
    await db.query(`delete from otp_challenges where phone in ('+918000000111', '+918000000198', '+919000000005')`);
    await db.end();
    await app.close();
  });

  it("answers 503 for registered, unregistered and demo numbers alike", async () => {
    // Other test files sign the demo planner in with a code, so count only what this test adds.
    const count = async () => (await db.query(`select count(*)::int as n from otp_challenges where phone in ('+918000000111', '+918000000198', '+919000000005')`)).rows[0].n as number;
    const before = await count();
    for (const phone of ["+918000000111", "+918000000198", "+919000000005"]) {
      const res = await ask(phone).expect(503);
      expect(res.body.message).toBe("Sign-in by phone is not set up yet. Ask your company admin.");
    }
    expect(await count()).toBe(before);
  });

  it("still shows demo codes where DEMO_LOGIN_CODES is on, and nothing else changes", async () => {
    config.demoLoginCodes = true;
    try {
      for (const phone of ["+918000000111", "+918000000198"]) await ask(phone).expect(503);
      const res = await ask("+919000000005").expect(200);
      expect(res.body.devCode).toMatch(/^\d{6}$/);
    } finally {
      config.demoLoginCodes = false;
    }
  });
});
