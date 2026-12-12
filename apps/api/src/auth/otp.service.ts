import { ConflictException, HttpStatus, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { OTP_LENGTH, type RoleKey } from "@pmis/shared";
import { InjectDb, type Db } from "../common/db.module";
import { identities, memberships, otpChallenges, tenants } from "../db/schema";
import { type AuthConfig, InjectAuthConfig } from "./auth-config";
import { dbNow, failures, lockKey, loginError, recordFailure, tooMany } from "./login-limits";
import { sessionSecret } from "./session";
import { OtpDelivery } from "./sms/otp-delivery";
import { InjectSmsSender, type SmsSender } from "./sms/sms-sender";

/** Phone login rules (ADR 0016). Limits are counted in the database, so they hold across restarts and API instances. */
export const OTP_RULES = {
  /** How long a code works. */
  codeSeconds: 5 * 60,
  /** Wrong codes that lock a challenge; the person must ask for a new code. */
  maxWrongCodes: 5,
  /** Wrong codes for one phone, across its challenges, within `phoneWindowSeconds` that lock the phone. */
  maxWrongCodesPerPhone: 10,
  /** The rolling window for wrong codes per phone; a sign-in does not clear it. */
  phoneWindowSeconds: 24 * 3600,
  /** Wait before another code for the same phone, unless the last one was used to sign in. */
  resendSeconds: 30,
  /** Codes per phone per hour, counted since the last successful sign-in with that phone. */
  perPhonePerHour: 5,
  /** Codes per client address per hour that were not used to sign in. */
  perIpPerHour: 30,
} as const;

const HOUR_MS = 3600_000;
const PHONE_LOCKED = "Too many wrong codes for this number. Try again in {wait}.";

type Candidate = { identityId: string; membershipId: string; role: RoleKey; tenantId: string; tenantCode: string; tenantName: string; tenantDemo: boolean };

@Injectable()
export class OtpService {
  constructor(
    @InjectDb() private readonly db: Db,
    @InjectSmsSender() private readonly sms: SmsSender,
    @InjectAuthConfig() private readonly config: AuthConfig,
    private readonly delivery: OtpDelivery,
  ) {}

  /**
   * Creates a challenge for a phone (E.164) and sends its code, if the phone belongs to an active member of any tenant.
   * The answer is the same either way, and comes before the SMS provider is called (OtpDelivery), so neither its
   * content, its status nor its timing tells who has an account.
   * `devCode` comes back only when no SMS is sent: with the development provider, or, when DEMO_LOGIN_CODES is on,
   * for a phone that belongs to demo tenants only.
   */
  async request(phone: string, ip: string) {
    const code = String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");
    const id = randomUUID();
    const candidates = await this.candidates(phone);
    const registered = candidates.length > 0;
    // Demo phone numbers are placeholders that may belong to strangers: their codes are never sent by SMS, and shown
    // on screen only where demo codes are turned on. Elsewhere they cannot sign in by phone, like a number nobody has.
    const demoOnly = registered && candidates.every((c) => c.tenantDemo);
    const showDemoCode = demoOnly && this.config.demoLoginCodes;
    if (!this.sms.canSend && !showDemoCode) {
      // Same for every number, registered or not.
      throw new ServiceUnavailableException("Sign-in by phone is not set up yet. Ask your company admin.");
    }
    const send = registered && !demoOnly;
    const showCode = registered && (this.sms.showsCode || showDemoCode);
    const usable = send || showCode;

    await this.db.transaction(async (tx) => {
      // Serialise requests for the same phone and the same address, so concurrent requests cannot both pass a limit.
      // Always phone first, then address, so two requests never wait on each other in a cycle.
      await lockKey(tx, `otp:phone:${phone}`);
      await lockKey(tx, `otp:ip:${ip}`);
      await tx.delete(otpChallenges).where(sql`${otpChallenges.createdAt} < now() - interval '1 day'`);

      const locked = await failures(tx, "otp", "subject", phone, OTP_RULES.maxWrongCodesPerPhone, OTP_RULES.phoneWindowSeconds);
      if (locked.retryAfterMs !== null) throw tooMany(PHONE_LOCKED, locked.retryAfterMs);

      // Times from the database clock, which also stamped the challenges.
      const now = await dbNow(tx);
      const recent = await tx
        .select({ createdAt: otpChallenges.createdAt, consumedAt: otpChallenges.consumedAt })
        .from(otpChallenges)
        .where(and(eq(otpChallenges.phone, phone), sql`${otpChallenges.createdAt} > now() - interval '1 hour'`))
        .orderBy(sql`${otpChallenges.createdAt} desc`);
      const latest = recent[0];
      if (latest && !latest.consumedAt) {
        const wait = latest.createdAt.getTime() + OTP_RULES.resendSeconds * 1000 - now;
        if (wait > 0) throw tooMany("Wait {wait} before asking for another code.", wait);
      }
      const lastSignIn = recent.findIndex((r) => r.consumedAt);
      const sinceSignIn = lastSignIn === -1 ? recent : recent.slice(0, lastSignIn);
      if (sinceSignIn.length >= OTP_RULES.perPhonePerHour) {
        const oldest = sinceSignIn[sinceSignIn.length - 1]!;
        throw tooMany("Too many codes for this number. Try again in {wait}.", oldest.createdAt.getTime() + HOUR_MS - now);
      }

      const [fromIp] = await tx
        .select({ n: sql<number>`count(*)::int`, oldest: sql<string>`min(${otpChallenges.createdAt})` })
        .from(otpChallenges)
        .where(and(eq(otpChallenges.ip, ip), sql`${otpChallenges.consumedAt} is null`, sql`${otpChallenges.createdAt} > now() - interval '1 hour'`));
      if (fromIp!.n >= OTP_RULES.perIpPerHour) {
        throw tooMany("Too many codes from this network. Try again in {wait}.", new Date(fromIp!.oldest).getTime() + HOUR_MS - now);
      }

      await tx.insert(otpChallenges).values({
        id,
        phone,
        ip,
        codeHash: codeHash(id, code),
        sent: usable,
        expiresAt: sql`now() + make_interval(secs => ${OTP_RULES.codeSeconds})`,
      });
    });

    // In the background: the answer does not wait for the provider, and a failed send is logged and retried there.
    if (send) this.delivery.deliver({ phone, code, stillWanted: () => this.isCurrent(id, phone) });
    return {
      phone,
      expiresInSeconds: OTP_RULES.codeSeconds,
      resendAfterSeconds: OTP_RULES.resendSeconds,
      ...(showCode ? { devCode: code } : {}),
    };
  }

  /**
   * Checks a code against the phone's latest challenge and returns who signs in.
   * A wrong code counts against the challenge (the fifth locks it) and against the phone across its challenges
   * (the tenth within a day locks the phone until the oldest of them is a day old); a sign-in clears neither.
   * A right code is used up, unless the phone belongs to people in several tenants and no tenant was chosen: then
   * the tenants come back (409) and the code stays valid for the second call with the chosen tenant, like the
   * password login.
   */
  async verify(phone: string, code: string, ip: string, tenantCode?: string) {
    const outcome = await this.db.transaction(async (tx) => {
      await lockKey(tx, `otp:phone:${phone}`);
      const phoneFailures = await failures(tx, "otp", "subject", phone, OTP_RULES.maxWrongCodesPerPhone, OTP_RULES.phoneWindowSeconds);
      if (phoneFailures.retryAfterMs !== null) return { kind: "phone_locked" as const, retryAfterMs: phoneFailures.retryAfterMs };

      const [c] = await tx
        .select({ ...getTableColumns(otpChallenges), expired: sql<boolean>`${otpChallenges.expiresAt} <= now()` })
        .from(otpChallenges)
        .where(eq(otpChallenges.phone, phone))
        .orderBy(sql`${otpChallenges.createdAt} desc`)
        .limit(1)
        .for("update");
      if (!c || c.consumedAt || c.expired) return { kind: "expired" as const };
      if (c.failedAttempts >= OTP_RULES.maxWrongCodes) return { kind: "locked" as const };

      if (!c.sent || !sameHash(c.codeHash, codeHash(c.id, code))) {
        const failed = c.failedAttempts + 1;
        await tx.update(otpChallenges).set({ failedAttempts: failed }).where(eq(otpChallenges.id, c.id));
        await recordFailure(tx, "otp", phone, ip);
        const after = await failures(tx, "otp", "subject", phone, OTP_RULES.maxWrongCodesPerPhone, OTP_RULES.phoneWindowSeconds);
        if (after.retryAfterMs !== null) return { kind: "phone_locked" as const, retryAfterMs: after.retryAfterMs };
        if (failed >= OTP_RULES.maxWrongCodes) return { kind: "locked" as const };
        return { kind: "wrong" as const, attemptsLeft: Math.min(OTP_RULES.maxWrongCodes - failed, OTP_RULES.maxWrongCodesPerPhone - after.count) };
      }

      const all = await this.candidates(phone, tx);
      const matches = tenantCode ? all.filter((m) => m.tenantCode === tenantCode) : all;
      // Several companies, or a company the phone is not in: ask again, and keep the code for the answer.
      if (all.length > 0 && matches.length !== 1) return { kind: "choose" as const, tenants: all.map((m) => ({ code: m.tenantCode, name: m.tenantName })) };
      await tx.update(otpChallenges).set({ consumedAt: sql`now()` }).where(eq(otpChallenges.id, c.id));
      if (matches.length === 0) return { kind: "nobody" as const };
      return { kind: "ok" as const, match: matches[0]! };
    });

    switch (outcome.kind) {
      case "phone_locked":
        throw tooMany(PHONE_LOCKED, outcome.retryAfterMs, "locked");
      case "expired":
        throw loginError(HttpStatus.UNAUTHORIZED, "expired", "This code has expired or was already used. Ask for a new code.");
      case "locked":
        throw loginError(HttpStatus.TOO_MANY_REQUESTS, "locked", "Too many wrong codes. Ask for a new code.");
      case "wrong":
        throw loginError(HttpStatus.UNAUTHORIZED, "wrong", `The code is not correct. ${outcome.attemptsLeft} ${outcome.attemptsLeft === 1 ? "try" : "tries"} left.`, {
          attemptsLeft: outcome.attemptsLeft,
        });
      case "choose":
        throw new ConflictException({ message: "This phone number belongs to more than one company. Choose one.", tenants: outcome.tenants });
      case "nobody":
        throw new UnauthorizedException("No active account uses this phone number.");
      case "ok": {
        const m = outcome.match;
        return { ctx: { tenantId: m.tenantId, identityId: m.identityId, membershipId: m.membershipId, role: m.role } };
      }
    }
  }

  /** Whether a challenge is still the phone's latest, unused and unexpired: a retried SMS is only sent then. */
  private async isCurrent(id: string, phone: string) {
    const [latest] = await this.db
      .select({ id: otpChallenges.id, open: sql<boolean>`${otpChallenges.consumedAt} is null and ${otpChallenges.expiresAt} > now()` })
      .from(otpChallenges)
      .where(eq(otpChallenges.phone, phone))
      .orderBy(sql`${otpChallenges.createdAt} desc`)
      .limit(1);
    return latest?.id === id && latest.open;
  }

  /** Active members with this phone, across tenants (v1: one membership per identity, ADR 0002). */
  private async candidates(phone: string, db: Pick<Db, "select"> = this.db): Promise<Candidate[]> {
    return (await db
      .select({
        identityId: identities.id,
        membershipId: memberships.id,
        role: memberships.role,
        tenantId: tenants.id,
        tenantCode: tenants.code,
        tenantName: tenants.name,
        tenantDemo: tenants.demo,
      })
      .from(identities)
      .innerJoin(memberships, and(eq(memberships.identityId, identities.id), eq(memberships.tenantId, identities.homeTenantId)))
      .innerJoin(tenants, eq(tenants.id, identities.homeTenantId))
      .where(and(eq(identities.phone, phone), eq(memberships.active, true)))) as Candidate[];
  }
}

/** HMAC of the code with the server secret, bound to its challenge, so a copied hash is useless elsewhere. */
function codeHash(challengeId: string, code: string) {
  return createHmac("sha256", sessionSecret()).update(`${challengeId}:${code}`).digest("hex");
}

function sameHash(a: string, b: string) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}
