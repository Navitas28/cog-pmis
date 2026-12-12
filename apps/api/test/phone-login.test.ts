import { type INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD_RULES } from "../src/auth/auth.service";
import { OTP_RULES } from "../src/auth/otp.service";
import { addSystemRoles, createTestApp } from "./helpers";

/**
 * Phone login with one-time codes (ADR 0016), on people and tenants of its own, so the limits it trips
 * never touch the demo users other test files sign in as.
 */
describe("phone login", () => {
  let app: INestApplication;
  let db: Client;
  /** A different client address per test, so the per-address limit of one test does not reach the next (TRUST_PROXY). */
  let ip = 0;
  const from = () => `198.51.100.${++ip}`;
  const ask = (phone: string, addr = from()) => request(app.getHttpServer()).post("/api/v1/auth/otp/request").set("x-forwarded-for", addr).send({ phone });
  const verify = (body: object, agent = request.agent(app.getHttpServer())) => agent.post("/api/v1/auth/otp/verify").set("x-forwarded-for", from()).send(body);
  /** Moves a phone's challenges back in time, as if `seconds` had passed. */
  const age = (phone: string, seconds: number) =>
    db.query(`update otp_challenges set created_at = created_at - make_interval(secs => $2), expires_at = expires_at - make_interval(secs => $2) where phone = $1`, [phone, seconds]);

  const tenants: Record<string, string> = {};
  /** Adds a person with a phone (and optionally a password) to a test tenant. */
  async function person(tenant: string, phone: string | null, role = "site_engineer", opts: { active?: boolean; email?: string; password?: string } = {}) {
    const email = opts.email ?? `${role}.${Math.random().toString(36).slice(2, 8)}@${tenant}.test`;
    const hash = opts.password ? await bcrypt.hash(opts.password, 4) : null;
    const identity = (
      await db.query(`insert into identities (home_tenant_id, email, phone, name, password_hash) values ($1, $2, $3, $4, $5) returning id`, [
        tenants[tenant],
        email,
        phone,
        `Person ${email}`,
        hash,
      ])
    ).rows[0].id as string;
    await db.query(`insert into memberships (tenant_id, identity_id, role, active) values ($1, $2, $3, $4)`, [tenants[tenant], identity, role, opts.active ?? true]);
    return { identity, email };
  }

  beforeAll(async () => {
    process.env.TRUST_PROXY = "1";
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    for (const [code, demo] of [
      ["phone-a", true],
      ["phone-b", true],
    ] as const) {
      tenants[code] = (await db.query(`insert into tenants (code, name, demo) values ($1, $2, $3) returning id`, [code, `Phone ${code.slice(-1).toUpperCase()} Builders`, demo])).rows[0].id;
      await addSystemRoles(db, tenants[code]!);
    }
  });
  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await db.query(`delete from otp_challenges where phone like '+9180%' or ip like '198.51.100.%'`);
    await db.query(`delete from login_failures where subject like '+9180%' or ip like '198.51.100.%'`);
    await db.end();
    await app.close();
  });

  it("signs in with the code sent to the phone, into the person's tenant and role", async () => {
    const p = await person("phone-a", "+918000000001", "project_manager");
    const sent = await ask("080000 00001").expect(200);
    expect(sent.body).toMatchObject({ phone: "+918000000001", expiresInSeconds: OTP_RULES.codeSeconds, resendAfterSeconds: OTP_RULES.resendSeconds });
    expect(sent.body.devCode).toMatch(/^\d{6}$/);

    const agent = request.agent(app.getHttpServer());
    const res = await verify({ phone: "+91 80000 00001", code: sent.body.devCode }, agent).expect(200);
    expect(res.body).toMatchObject({ identity: { id: p.identity }, tenant: { code: "phone-a" }, role: "project_manager" });
    expect(res.headers["set-cookie"]?.[0]).toMatch(/^pmis_session=.+HttpOnly/);
    const me = await agent.get("/api/v1/auth/me").expect(200);
    expect(me.body.tenant.code).toBe("phone-a");

    // The code is stored only as a hash.
    const stored = (await db.query(`select code_hash from otp_challenges where phone = '+918000000001'`)).rows[0];
    expect(stored.code_hash).not.toContain(sent.body.devCode);
    expect(stored.code_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a code twice", async () => {
    await person("phone-a", "+918000000002");
    const code = (await ask("+918000000002").expect(200)).body.devCode;
    await verify({ phone: "+918000000002", code }).expect(200);
    const again = await verify({ phone: "+918000000002", code }).expect(401);
    expect(again.body).toMatchObject({ reason: "expired" });
  });

  it("refuses an expired code", async () => {
    await person("phone-a", "+918000000003");
    const code = (await ask("+918000000003").expect(200)).body.devCode;
    await age("+918000000003", OTP_RULES.codeSeconds + 1);
    const res = await verify({ phone: "+918000000003", code }).expect(401);
    expect(res.body).toMatchObject({ reason: "expired", message: "This code has expired or was already used. Ask for a new code." });
  });

  it("locks the attempt after five wrong codes, even for the right code, until a new code is asked for", async () => {
    await person("phone-a", "+918000000004");
    const code = (await ask("+918000000004").expect(200)).body.devCode as string;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 1; left--) {
      const res = await verify({ phone: "+918000000004", code: wrong }).expect(401);
      expect(res.body).toMatchObject({ reason: "wrong", attemptsLeft: left });
    }
    const fifth = await verify({ phone: "+918000000004", code: wrong }).expect(429);
    expect(fifth.body).toMatchObject({ reason: "locked", message: "Too many wrong codes. Ask for a new code." });
    await verify({ phone: "+918000000004", code }).expect(429);

    await age("+918000000004", OTP_RULES.resendSeconds);
    const fresh = (await ask("+918000000004").expect(200)).body.devCode;
    await verify({ phone: "+918000000004", code: fresh }).expect(200);
  });

  it("waits before sending another code to the same phone, unless the last one was used to sign in", async () => {
    await person("phone-a", "+918000000005");
    await ask("+918000000005").expect(200);
    const again = await ask("+918000000005").expect(429);
    expect(again.body).toMatchObject({ reason: "rate_limited" });
    expect(again.body.retryAfterSeconds).toBeGreaterThan(OTP_RULES.resendSeconds - 5);
    expect(again.body.retryAfterSeconds).toBeLessThanOrEqual(OTP_RULES.resendSeconds);
    expect(again.body.message).toMatch(/^Wait \d+ seconds before asking for another code\.$/);

    await age("+918000000005", OTP_RULES.resendSeconds);
    const code = (await ask("+918000000005").expect(200)).body.devCode;
    await verify({ phone: "+918000000005", code }).expect(200);
    // Signed in: signing in again on another device needs no wait.
    await ask("+918000000005").expect(200);
  });

  it("sends one code when the same phone asks several times at once", async () => {
    await person("phone-a", "+918000000010");
    const statuses = (await Promise.all([1, 2, 3, 4].map(() => ask("+918000000010")))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429, 429, 429]);
  });

  it(`sends at most ${OTP_RULES.perPhonePerHour} codes an hour to one phone, counted since its last sign-in`, async () => {
    await person("phone-a", "+918000000006");
    for (let i = 0; i < OTP_RULES.perPhonePerHour; i++) {
      await ask("+918000000006").expect(200);
      await age("+918000000006", OTP_RULES.resendSeconds);
    }
    const blocked = await ask("+918000000006").expect(429);
    expect(blocked.body.message).toMatch(/^Too many codes for this number\. Try again in \d+ minutes\.$/);
    // The oldest leaves the hour: one more is allowed.
    await db.query(`update otp_challenges set created_at = now() - interval '61 minutes' where id = (select id from otp_challenges where phone = '+918000000006' order by created_at limit 1)`);
    const code = (await ask("+918000000006").expect(200)).body.devCode;
    await verify({ phone: "+918000000006", code }).expect(200);
    // A sign-in starts the count again.
    await ask("+918000000006").expect(200);
  });

  it(`sends at most ${OTP_RULES.perIpPerHour} unused codes an hour to one client address, the limits kept in the database`, async () => {
    const addr = from();
    for (let i = 0; i < OTP_RULES.perIpPerHour; i++) await ask(`+9180100${String(i).padStart(5, "0")}`, addr).expect(200);
    const blocked = await ask("+918019999999", addr).expect(429);
    expect(blocked.body.message).toMatch(/^Too many codes from this network\./);
    const counted = (await db.query(`select count(*)::int as n from otp_challenges where ip = $1`, [addr])).rows[0].n;
    expect(counted).toBe(OTP_RULES.perIpPerHour);
    // Another address is not held back.
    await ask("+918019999999").expect(200);
  });

  it("answers the same for a number without an account, sends nothing and accepts no code", async () => {
    await person("phone-a", "+918000000007", "site_engineer", { active: false });
    for (const phone of ["+918000000099", "+918000000007"]) {
      const res = await ask(phone).expect(200);
      expect(Object.keys(res.body).sort()).toEqual(["expiresInSeconds", "phone", "resendAfterSeconds"]);
      for (const code of ["000000", "123456"]) expect((await verify({ phone, code }).expect(401)).body.reason).toBe("wrong");
    }
  });

  it("refuses a malformed phone or code", async () => {
    const bad = await ask("12345").expect(400);
    expect(bad.body.issues[0]).toMatchObject({ path: "phone", message: "Enter a valid mobile number" });
    const code = await verify({ phone: "+918000000001", code: "12a456" }).expect(400);
    expect(code.body.issues[0]).toMatchObject({ path: "code", message: "Enter the 6-digit code" });
  });

  it("keeps tenants apart: a phone in two tenants chooses one, and the session holds that tenant only", async () => {
    const a = await person("phone-a", "+918000000008", "project_manager");
    const b = await person("phone-b", "+918000000008", "site_engineer");
    // Unique per tenant (ADR 0002).
    await expect(person("phone-b", "+918000000008")).rejects.toThrow(/identities_tenant_phone/);
    await db.query(`insert into projects (tenant_id, code, name, vertical) values ($1, 'PB-1', 'Phone B Depot', 'building')`, [tenants["phone-b"]]);
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) select p.id, m.id, p.tenant_id from projects p, memberships m where p.code = 'PB-1' and m.identity_id = $1`, [b.identity]);

    const code = (await ask("+918000000008").expect(200)).body.devCode;
    const choose = await verify({ phone: "+918000000008", code }).expect(409);
    expect(choose.body.tenants).toEqual(
      expect.arrayContaining([
        { code: "phone-a", name: "Phone A Builders" },
        { code: "phone-b", name: "Phone B Builders" },
      ]),
    );
    // A company the phone is not in asks again and keeps the code.
    expect((await verify({ phone: "+918000000008", code, tenantCode: "navkar" }).expect(409)).body.tenants).toHaveLength(2);
    const agent = request.agent(app.getHttpServer());
    const res = await verify({ phone: "+918000000008", code, tenantCode: "phone-b" }, agent).expect(200);
    expect(res.body).toMatchObject({ identity: { id: b.identity }, tenant: { code: "phone-b" }, role: "site_engineer" });
    const projects = (await agent.get("/api/v1/projects").expect(200)).body as { name: string }[];
    expect(projects.map((p) => p.name)).toEqual(["Phone B Depot"]);
    expect(a.identity).not.toBe(b.identity);
    // Used once, for one tenant.
    await verify({ phone: "+918000000008", code, tenantCode: "phone-a" }).expect(401);
  });

  it("keeps password sign-in for tenant admins only", async () => {
    await person("phone-a", null, "admin", { email: "admin@phone-a.test", password: "secret-pass" });
    await person("phone-a", null, "project_manager", { email: "pm@phone-a.test", password: "secret-pass" });
    const http = () => request(app.getHttpServer()).post("/api/v1/auth/login");
    const admin = await http().send({ email: "admin@phone-a.test", password: "secret-pass" }).expect(200);
    expect(admin.body).toMatchObject({ role: "admin", tenant: { code: "phone-a" } });
    const pm = await http().send({ email: "pm@phone-a.test", password: "secret-pass" }).expect(403);
    expect(pm.body.message).toBe("Password sign-in is only for company admins. Sign in with a code sent to your phone.");
    // A wrong password says nothing about the role.
    expect((await http().send({ email: "pm@phone-a.test", password: "wrong" }).expect(401)).body.message).toBe("Email or password is incorrect");
    // The seeded project manager has no password at all.
    await http().send({ email: "pm@navkar.demo", password: "demo1234" }).expect(401);
  });

  it(`locks a phone after ${OTP_RULES.maxWrongCodesPerPhone} wrong codes in a day across its codes; a sign-in clears nothing`, async () => {
    const phone = "+918000000020";
    await person("phone-a", phone);
    const wrongFor = (code: string) => (code === "000000" ? "111111" : "000000");
    // Five wrong codes lock the first code.
    let code = (await ask(phone).expect(200)).body.devCode as string;
    for (let i = 0; i < 4; i++) await verify({ phone, code: wrongFor(code) }).expect(401);
    expect((await verify({ phone, code: wrongFor(code) }).expect(429)).body.reason).toBe("locked");
    // A new code: the tries left count down to what the phone has left, and the right code still signs in.
    await age(phone, OTP_RULES.resendSeconds);
    code = (await ask(phone).expect(200)).body.devCode as string;
    for (const left of [4, 3, 2, 1]) expect((await verify({ phone, code: wrongFor(code) }).expect(401)).body).toMatchObject({ reason: "wrong", attemptsLeft: left });
    // Nine wrong so far, then a sign-in: the failures stay.
    await verify({ phone, code }).expect(200);
    code = (await ask(phone).expect(200)).body.devCode as string;
    const tenth = await verify({ phone, code: wrongFor(code) }).expect(429);
    expect(tenth.body).toMatchObject({ reason: "locked" });
    expect(tenth.body.message).toMatch(/^Too many wrong codes for this number\. Try again in \d+ hours\.$/);
    expect(tenth.body.retryAfterSeconds).toBeGreaterThan(OTP_RULES.phoneWindowSeconds - 120);
    // Locked: the right code is refused, and no new code is sent, from any address.
    expect((await verify({ phone, code }).expect(429)).body.reason).toBe("locked");
    await age(phone, OTP_RULES.resendSeconds);
    expect((await ask(phone).expect(429)).body.message).toMatch(/^Too many wrong codes for this number\./);
    const stored = (await db.query(`select count(*)::int as n from login_failures where method = 'otp' and subject = $1`, [phone])).rows[0].n;
    expect(stored).toBe(OTP_RULES.maxWrongCodesPerPhone);
    // When the oldest failure is a day old, the phone opens again.
    await db.query(`update login_failures set created_at = now() - interval '24 hours 1 minute' where id = (select id from login_failures where subject = $1 order by created_at limit 1)`, [phone]);
    code = (await ask(phone).expect(200)).body.devCode as string;
    await verify({ phone, code }).expect(200);
  });

  it("locks an unregistered number the same way", async () => {
    const phone = "+918000000021";
    for (let round = 0; round < 2; round++) {
      await ask(phone).expect(200);
      for (let i = 0; i < OTP_RULES.maxWrongCodes - 1; i++) await verify({ phone, code: "000000" }).expect(401);
      await verify({ phone, code: "000000" }).expect(429);
      await age(phone, OTP_RULES.resendSeconds);
    }
    expect((await ask(phone).expect(429)).body.message).toMatch(/^Too many wrong codes for this number\./);
  });

  it(`locks an email after ${PASSWORD_RULES.perEmail} wrong passwords, even for the right one, with the same messages for unknown emails`, async () => {
    await person("phone-a", null, "admin", { email: "locked.admin@phone-a.test", password: "secret-pass" });
    const login = (email: string, password: string) => request(app.getHttpServer()).post("/api/v1/auth/login").set("x-forwarded-for", from()).send({ email, password });
    for (const email of ["locked.admin@phone-a.test", "nobody@phone-a.test"]) {
      for (let i = 0; i < PASSWORD_RULES.perEmail; i++) expect((await login(email, "wrong").expect(401)).body.message).toBe("Email or password is incorrect");
      const locked = await login(email, "secret-pass").expect(429);
      expect(locked.body).toMatchObject({ reason: "rate_limited" });
      expect(locked.body.message).toMatch(/^Too many failed sign-ins for this email\. Try again in \d+ minutes\.$/);
    }
    // Upper case is the same email.
    await login("Locked.Admin@phone-a.test", "secret-pass").expect(429);
    // When the oldest failure leaves the hour, the right password works again; the success clears nothing.
    await db.query(`update login_failures set created_at = now() - interval '61 minutes' where id = (select id from login_failures where subject = 'locked.admin@phone-a.test' order by created_at limit 1)`);
    await login("locked.admin@phone-a.test", "secret-pass").expect(200);
    // One more wrong password is the tenth in the hour again, and locks the email.
    await login("locked.admin@phone-a.test", "wrong").expect(401);
    await login("locked.admin@phone-a.test", "secret-pass").expect(429);
  });

  it(`locks a client address after ${PASSWORD_RULES.perIp} wrong passwords across emails`, async () => {
    await person("phone-a", null, "admin", { email: "ip.admin@phone-a.test", password: "secret-pass" });
    const addr = from();
    const login = (email: string, password: string, a = addr) => request(app.getHttpServer()).post("/api/v1/auth/login").set("x-forwarded-for", a).send({ email, password });
    for (let i = 0; i < PASSWORD_RULES.perIp; i++) await login(`guess${i}@phone-a.test`, "wrong").expect(401);
    const blocked = await login("ip.admin@phone-a.test", "secret-pass").expect(429);
    expect(blocked.body.message).toMatch(/^Too many failed sign-ins from this network\./);
    // Another address is not held back.
    await login("ip.admin@phone-a.test", "secret-pass", from()).expect(200);
  });
});
