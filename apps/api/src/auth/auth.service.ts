import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { isTenantAdmin } from "@pmis/shared";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { InjectDb, type Db } from "../common/db.module";
import type { Caller } from "../common/request-context";
import { loadAccess } from "../roles/access";
import { identities, memberships, tenants } from "../db/schema";
import { failures, lockKey, recordFailure, tooMany } from "./login-limits";

/** Password sign-in limits (ADR 0016), counted in the database like the phone login limits. */
export const PASSWORD_RULES = {
  /** Wrong passwords for one email within the window that lock it, whether or not the email has an account. */
  perEmail: 10,
  /** Wrong passwords from one client address within the window that lock that address. */
  perIp: 30,
  /** The rolling window for both; a successful sign-in does not clear it. */
  windowSeconds: 3600,
} as const;

/** Compared against when no password hash matches the email, so a missing account takes as long as a wrong password. */
let dummyHash: Promise<string> | undefined;
const dummy = () => (dummyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), 10));

@Injectable()
export class AuthService {
  constructor(@InjectDb() private readonly db: Db) {}

  /**
   * Finds the identity for an email and password. Only tenant admins sign in with a password; everyone else uses a
   * one-time code sent to their phone (ADR 0016). A tenant admin is a member whose role manages users and roles
   * (edit on the users module, ADR 0019), so the rule follows the role model, not a role name.
   * The same email can exist in several tenants (ADR 0002); then the caller must pass tenantCode.
   * Wrong passwords count against the email and the client address (PASSWORD_RULES); at the limit both lock, even
   * for the right password, until enough failures are older than the window.
   */
  async login(email: string, password: string, ip: string, tenantCode?: string) {
    const subject = email.trim().toLowerCase();
    const outcome = await this.db.transaction(async (tx) => {
      // Serialise attempts for one email, then one address, so concurrent guesses cannot pass the limit together.
      await lockKey(tx, `login:email:${subject}`);
      await lockKey(tx, `login:ip:${ip}`);
      const byEmail = await failures(tx, "password", "subject", subject, PASSWORD_RULES.perEmail, PASSWORD_RULES.windowSeconds);
      if (byEmail.retryAfterMs !== null) return { kind: "locked" as const, message: "Too many failed sign-ins for this email. Try again in {wait}.", retryAfterMs: byEmail.retryAfterMs };
      const byIp = await failures(tx, "password", "ip", ip, PASSWORD_RULES.perIp, PASSWORD_RULES.windowSeconds);
      if (byIp.retryAfterMs !== null) return { kind: "locked" as const, message: "Too many failed sign-ins from this network. Try again in {wait}.", retryAfterMs: byIp.retryAfterMs };

      const rows = await tx
        .select({ identity: identities, membership: memberships, tenant: tenants })
        .from(identities)
        .innerJoin(memberships, eq(memberships.identityId, identities.id))
        .innerJoin(tenants, eq(tenants.id, identities.homeTenantId))
        .where(eq(identities.email, subject));

      const matches = [];
      let compared = false;
      for (const r of rows) {
        if (!r.membership.active) continue;
        if (tenantCode && r.tenant.code !== tenantCode) continue;
        if (!r.identity.passwordHash) continue;
        compared = true;
        if (await bcrypt.compare(password, r.identity.passwordHash)) matches.push(r);
      }
      if (!compared) await bcrypt.compare(password, await dummy());
      if (matches.length === 0) {
        await recordFailure(tx, "password", subject, ip);
        return { kind: "wrong" as const };
      }
      return { kind: "right" as const, matches };
    });
    if (outcome.kind === "locked") throw tooMany(outcome.message, outcome.retryAfterMs);
    if (outcome.kind === "wrong") throw new UnauthorizedException("Email or password is incorrect");

    const admins = [];
    for (const m of outcome.matches) if (isTenantAdmin(await loadAccess(this.db, m.tenant.id, m.membership.id))) admins.push(m);
    if (admins.length === 0) throw new ForbiddenException("Password sign-in is only for company admins. Sign in with a code sent to your phone.");
    if (admins.length > 1) {
      throw new ConflictException({
        message: "This email belongs to more than one company. Choose one.",
        tenants: admins.map((m) => ({ code: m.tenant.code, name: m.tenant.name })),
      });
    }
    const m = admins[0]!;
    return {
      ctx: { tenantId: m.tenant.id, identityId: m.identity.id, membershipId: m.membership.id, role: m.membership.role },
    };
  }

  /** The signed-in person, their tenant, and what their role allows (ADR 0019), so screens show only what they can use. */
  async me(ctx: Caller) {
    const tenant = await this.db.query.tenants.findFirst({ where: eq(tenants.id, ctx.tenantId) });
    const identity = ctx.identityId ? await this.db.query.identities.findFirst({ where: eq(identities.id, ctx.identityId) }) : null;
    const access = await loadAccess(this.db, ctx.tenantId, ctx.membershipId);
    if (!access) throw new UnauthorizedException("Your membership is no longer active");
    return {
      identity: identity ? { id: identity.id, name: identity.name, email: identity.email } : null,
      tenant: tenant ? { id: tenant.id, code: tenant.code, name: tenant.name, labelOverrides: tenant.labelOverrides, demo: tenant.demo, test: tenant.test } : null,
      role: access.role.key,
      access,
    };
  }
}
