import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { SMS_SENDER, type SmsSender } from "../src/auth/sms/sms-sender";
import { DEMO_PASSWORD, demoUser } from "../src/db/seed/users";
import { configureApp } from "../src/main";

/** The whole API on the test database. `sms` replaces the SMS adapter, which is the development one otherwise. */
export async function createTestApp(options: { sms?: SmsSender } = {}): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.sms) builder.overrideProvider(SMS_SENDER).useValue(options.sms);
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
