import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import type { Caller } from "../common/request-context";
import { loadAccess } from "../roles/access";
import { identities, memberships, tenants } from "../db/schema";

@Injectable()
export class AuthService {
  constructor(@InjectDb() private readonly db: Db) {}

  /**
   * Finds the identity for an email and password.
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
      if (await bcrypt.compare(password, r.identity.passwordHash)) matches.push(r);
    }
    if (matches.length === 0) throw new UnauthorizedException("Email or password is incorrect");
    if (matches.length > 1) {
      throw new ConflictException({
        message: "This email belongs to more than one company. Choose one.",
        tenants: matches.map((m) => ({ code: m.tenant.code, name: m.tenant.name })),
      });
    }
    const m = matches[0]!;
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
      tenant: tenant ? { id: tenant.id, code: tenant.code, name: tenant.name, labelOverrides: tenant.labelOverrides, demo: tenant.demo } : null,
      role: access.role.key,
      access,
    };
  }
}
