import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SmsSender } from "../src/auth/sms/sms-sender";
import { addSystemRoles, createTestApp } from "./helpers";

/** Tenants that are not demo tenants get a real SMS through the adapter, and the code never comes back. */
describe("phone login with an SMS provider", () => {
  let app: INestApplication;
  let db: Client;
  let tenantId: string;
  const outbox: { phone: string; code: string }[] = [];
  let failNext = false;
  const sms: SmsSender = {
    name: "fake",
    showsCode: false,
    sendOtp(phone, code) {
      if (failNext) {
        failNext = false;
        return Promise.reject(new Error("provider down"));
      }
      outbox.push({ phone, code });
      return Promise.resolve();
    },
  };

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    tenantId = (await db.query(`insert into tenants (code, name) values ('phone-real', 'Phone Real Builders') returning id`)).rows[0].id;
    await addSystemRoles(db, tenantId);
    const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'eng@phone-real.test', '+918000000101', 'Real Engineer') returning id`, [tenantId])).rows[0].id;
    await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'site_engineer')`, [tenantId, identity]);
  });
  afterAll(async () => {
    await db.query(`delete from otp_challenges where phone like '+9180000001%'`);
    await db.end();
    await app.close();
  });

  it("sends the code by SMS and does not return it", async () => {
    const res = await request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone: "+918000000101" }).expect(200);
    expect(res.body.devCode).toBeUndefined();
    expect(outbox).toEqual([{ phone: "+918000000101", code: expect.stringMatching(/^\d{6}$/) }]);
    const me = await request(app.getHttpServer()).post("/api/v1/auth/otp/verify").send({ phone: "+918000000101", code: outbox[0]!.code }).expect(200);
    expect(me.body.tenant.code).toBe("phone-real");
  });

  it("reports a failed send and lets the person try again at once", async () => {
    failNext = true;
    const failed = await request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone: "+918000000101" }).expect(503);
    expect(failed.body.message).toBe("We could not send the code. Try again in a minute.");
    await request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone: "+918000000101" }).expect(200);
    expect(outbox).toHaveLength(2);
  });
});
