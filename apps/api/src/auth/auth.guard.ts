import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { can } from "@pmis/shared";
import { eq } from "drizzle-orm";
import { type Db, InjectDb } from "../common/db.module";
import { ADAPTER_ACCESS, ADAPTER_ONLY, DEMO_ONLY, IS_PUBLIC, PERMISSION, type PermissionRule, type RequestContext, SIGNED_IN, TEST_COMPANY_ONLY } from "../common/request-context";
import { tenants } from "../db/schema";
import { loadAccess } from "../roles/access";
import { ApiKeyService } from "./api-key.service";
import { SESSION_COOKIE, verifySession } from "./session";

/**
 * Global guard: every endpoint needs a session cookie or an adapter API key unless marked @Public().
 * The caller's role is loaded on every request, so a changed role applies at once (ADR 0019).
 * Every other endpoint declares who may call it: @Permission(module, action), @SignedIn() or @AdapterOnly();
 * an endpoint with none of them is refused, so a new endpoint cannot be open by accident.
 * @DemoOnly() endpoints exist only for demo tenants, @TestCompanyOnly() endpoints only for test companies (ADR 0028).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly apiKeys: ApiKeyService,
    @InjectDb() private readonly db: Db,
  ) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const targets = [ec.getHandler(), ec.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ec.switchToHttp().getRequest();
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const caller = bearer ? await this.apiKeys.verify(bearer) : await verifySession(req.cookies?.[SESSION_COOKIE] ?? "");
    if (!caller) throw new UnauthorizedException();
    const access = caller.source === "adapter" ? ADAPTER_ACCESS : await loadAccess(this.db, caller.tenantId, caller.membershipId);
    if (!access) throw new UnauthorizedException("Your membership is no longer active");
    const ctx: RequestContext = { ...caller, role: access.role.key, access };
    req.ctx = ctx;

    if (this.reflector.getAllAndOverride<boolean>(DEMO_ONLY, targets)) {
      const tenant = await this.db.query.tenants.findFirst({ columns: { demo: true }, where: eq(tenants.id, ctx.tenantId) });
      if (!tenant?.demo) throw new NotFoundException();
    }
    if (this.reflector.getAllAndOverride<boolean>(TEST_COMPANY_ONLY, targets)) {
      const tenant = await this.db.query.tenants.findFirst({ columns: { test: true }, where: eq(tenants.id, ctx.tenantId) });
      if (!tenant?.test) throw new NotFoundException();
    }

    const rule = this.reflector.getAllAndOverride<PermissionRule | undefined>(PERMISSION, targets);
    const adapterOnly = this.reflector.getAllAndOverride<boolean>(ADAPTER_ONLY, targets);
    const signedIn = this.reflector.getAllAndOverride<boolean>(SIGNED_IN, targets);
    if (ctx.source === "adapter") {
      if (adapterOnly || rule?.adapter) return true;
      throw new ForbiddenException("Not available to API keys");
    }
    if (adapterOnly) throw new ForbiddenException("Only API keys call this endpoint");
    if (rule) {
      if (!can(access, rule.module, rule.action)) throw new ForbiddenException("Your role does not allow this");
      return true;
    }
    if (signedIn) return true;
    throw new ForbiddenException("This endpoint declares no permission");
  }
}
