import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import type { RoleKey } from "@pmis/shared";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { identities, memberships, tenants } from "../db/schema";

@Injectable()
export class AuthService {
  constructor(@InjectDb() private readonly db: Db) {}

  /**
   * Finds the identity for an email and password. Only tenant admins sign in with a password; everyone else uses a
   * one-time code sent to their phone (ADR 0016).
   * The same email can exist in several tenants (ADR 0002); then the caller must pass tenantCode.
   */
  async login(email: string, password: string, tenantCode?: string) {
    const rows = await this.db
      .select({ identity: identities, membership: memberships, tenant: tenants })
      .from(identities)
      .innerJoin(memberships, eq(memberships.identityId, identities.id))
      .innerJoin(tenants, eq(tenants.id, identities.homeTenantId))
      .where(eq(identities.email, email.trim().toLowerCase()));

    const matches = [];
    for (const r of rows) {
      if (!r.membership.active) continue;
      if (tenantCode && r.tenant.code !== tenantCode) continue;
      if (r.identity.passwordHash && (await bcrypt.compare(password, r.identity.passwordHash))) matches.push(r);
    }
    if (matches.length === 0) throw new UnauthorizedException("Email or password is incorrect");
    const admins = matches.filter((m) => m.membership.role === "admin");
    if (admins.length === 0) throw new ForbiddenException("Password sign-in is only for company admins. Sign in with a code sent to your phone.");
    if (admins.length > 1) {
      throw new ConflictException({
        message: "This email belongs to more than one company. Choose one.",
        tenants: admins.map((m) => ({ code: m.tenant.code, name: m.tenant.name })),
      });
    }
    const m = admins[0]!;
    return {
      ctx: { tenantId: m.tenant.id, identityId: m.identity.id, membershipId: m.membership.id, role: m.membership.role as RoleKey },
    };
  }

  async me(ctx: RequestContext) {
    const tenant = await this.db.query.tenants.findFirst({ where: eq(tenants.id, ctx.tenantId) });
    const identity = ctx.identityId ? await this.db.query.identities.findFirst({ where: eq(identities.id, ctx.identityId) }) : null;
    return {
      identity: identity ? { id: identity.id, name: identity.name, email: identity.email } : null,
      tenant: tenant ? { id: tenant.id, code: tenant.code, name: tenant.name, labelOverrides: tenant.labelOverrides, demo: tenant.demo } : null,
      role: ctx.role,
    };
  }
}
