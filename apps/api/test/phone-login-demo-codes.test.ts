import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SmsSender } from "../src/auth/sms/sms-sender";
import { createTestApp } from "./helpers";

/** DEMO_LOGIN_CODES off, with a real provider: demo phones get neither an SMS nor a code on screen. */
describe("phone login with demo codes off", () => {
  let app: INestApplication;
  let db: Client;
  const outbox: string[] = [];
  const sms: SmsSender = {
    name: "fake",
    showsCode: false,
    canSend: true,
    sendOtp(phone) {
      outbox.push(phone);
      return Promise.resolve();
    },
  };
  const ask = (phone: string) => request(app.getHttpServer()).post("/api/v1/auth/otp/request").send({ phone });

  beforeAll(async () => {
    app = await createTestApp({ sms, auth: { demoLoginCodes: false } });
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });
  afterAll(async () => {
    await db.query(`delete from otp_challenges where phone in ('+919000000004', '+918000000097')`);
    await db.query(`delete from login_failures where subject in ('+919000000004', '+918000000097')`);
    await db.end();
    await app.close();
  });

  it("answers a demo phone like a number nobody has, sends nothing and accepts no code", async () => {
    const demo = await ask("+919000000004").expect(200);
    const nobody = await ask("+918000000097").expect(200);
    for (const res of [demo, nobody]) expect(Object.keys(res.body).sort()).toEqual(["expiresInSeconds", "phone", "resendAfterSeconds"]);
    expect(outbox).toEqual([]);
    const sent = (await db.query(`select sent from otp_challenges where phone = '+919000000004' order by created_at desc limit 1`)).rows[0].sent;
    expect(sent).toBe(false);
    expect((await request(app.getHttpServer()).post("/api/v1/auth/otp/verify").send({ phone: "+919000000004", code: "123456" }).expect(401)).body.reason).toBe("wrong");
  });
});
