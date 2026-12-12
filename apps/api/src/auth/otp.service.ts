import { ConflictException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { OTP_LENGTH, type RoleKey } from "@pmis/shared";
import { InjectDb, type Db } from "../common/db.module";
import { identities, memberships, otpChallenges, tenants } from "../db/schema";
import { sessionSecret } from "./session";
import { InjectSmsSender, type SmsSender } from "./sms/sms-sender";

/** Phone login rules (ADR 0016). Limits are counted in the database, so they hold across restarts and API instances. */
export const OTP_RULES = {
  /** How long a code works. */
  codeSeconds: 5 * 60,
  /** Wrong codes that lock a challenge; the person must ask for a new code. */
  maxWrongCodes: 5,
  /** Wait before another code for the same phone, unless the last one was used to sign in. */
  resendSeconds: 30,
  /** Codes per phone per hour, counted since the last successful sign-in with that phone. */
  perPhonePerHour: 5,
  /** Codes per client address per hour that were not used to sign in. */
  perIpPerHour: 30,
} as const;

const HOUR_MS = 3600_000;

/** A failed step, as an HTTP error with a reason the login screen can act on. */
function otpError(status: number, reason: string, message: string, extra: Record<string, unknown> = {}) {
  return new HttpException({ statusCode: status, reason, message, ...extra }, status);
}

function tooMany(message: string, retryAfterMs: number) {
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return otpError(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", message.replace("{wait}", waitText(retryAfterSeconds)), { retryAfterSeconds });
}

function waitText(seconds: number) {
  if (seconds < 90) return `${seconds} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

type Candidate = { identityId: string; membershipId: string; role: RoleKey; tenantId: string; tenantCode: string; tenantName: string; tenantDemo: boolean };

@Injectable()
export class OtpService {
  private readonly log = new Logger(OtpService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    @InjectSmsSender() private readonly sms: SmsSender,
  ) {}

  /**
   * Creates a challenge for a phone (E.164) and sends its code, if the phone belongs to an active member of any tenant.
   * The answer is the same either way, so the login screen does not tell who has an account.
   * `devCode` is returned only when nothing is sent: with the development SMS adapter, or when the phone belongs to
   * demo tenants only.
   */
  async request(phone: string, ip: string) {
    const code = String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");
    const id = randomUUID();
    const candidates = await this.candidates(phone);
    const sent = candidates.length > 0;
    // Demo phone numbers are placeholders that may belong to strangers: their codes are shown, never sent.
    const demoOnly = sent && candidates.every((c) => c.tenantDemo);

    await this.db.transaction(async (tx) => {
      // Serialise requests for the same phone and the same address, so concurrent requests cannot both pass a limit.
      // Always phone first, then address, so two requests never wait on each other in a cycle.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:phone:${phone}`}))`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:ip:${ip}`}))`);
      await tx.delete(otpChallenges).where(sql`${otpChallenges.createdAt} < now() - interval '1 day'`);

      // Times from the database clock, which also stamped the challenges.
      const now = new Date((await tx.execute(sql`select now() as now`)).rows[0]!.now as Date | string).getTime();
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
        sent,
        expiresAt: sql`now() + make_interval(secs => ${OTP_RULES.codeSeconds})`,
      });
    });

    if (sent && !demoOnly) {
      try {
        await this.sms.sendOtp(phone, code);
      } catch (e) {
        // Nothing was delivered: drop the challenge so it neither blocks a retry nor counts against the limits.
        await this.db.delete(otpChallenges).where(eq(otpChallenges.id, id));
        if (e instanceof HttpException) throw e;
        this.log.error(`Could not send a code through ${this.sms.name}: ${String(e)}`);
        throw new ServiceUnavailableException("We could not send the code. Try again in a minute.");
      }
    }
    return {
      phone,
      expiresInSeconds: OTP_RULES.codeSeconds,
      resendAfterSeconds: OTP_RULES.resendSeconds,
      ...(demoOnly || (sent && this.sms.showsCode) ? { devCode: code } : {}),
    };
  }

  /**
   * Checks a code against the phone's latest challenge and returns who signs in.
   * A wrong code counts against the challenge; the fifth locks it. A right code is used up, unless the phone belongs
   * to people in several tenants and no tenant was chosen: then the tenants come back (409) and the code stays valid
   * for the second call with the chosen tenant, like the password login.
   */
  async verify(phone: string, code: string, tenantCode?: string) {
    const outcome = await this.db.transaction(async (tx) => {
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
        return failed >= OTP_RULES.maxWrongCodes ? { kind: "locked" as const } : { kind: "wrong" as const, attemptsLeft: OTP_RULES.maxWrongCodes - failed };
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
      case "expired":
        throw otpError(HttpStatus.UNAUTHORIZED, "expired", "This code has expired or was already used. Ask for a new code.");
      case "locked":
        throw otpError(HttpStatus.TOO_MANY_REQUESTS, "locked", "Too many wrong codes. Ask for a new code.");
      case "wrong":
        throw otpError(HttpStatus.UNAUTHORIZED, "wrong", `The code is not correct. ${outcome.attemptsLeft} ${outcome.attemptsLeft === 1 ? "try" : "tries"} left.`, {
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
