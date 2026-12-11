import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { eq } from "drizzle-orm";
import { type Db, InjectDb } from "../common/db.module";
import { DEMO_ONLY, IS_PUBLIC, ROLES } from "../common/request-context";
import { tenants } from "../db/schema";
import { ApiKeyService } from "./api-key.service";
import { SESSION_COOKIE, verifySession } from "./session";

/** Global guard: every endpoint needs a session cookie or an adapter API key unless marked @Public(). @DemoOnly() endpoints exist only for demo tenants. */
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
    req.ctx = bearer ? await this.apiKeys.verify(bearer) : await verifySession(req.cookies?.[SESSION_COOKIE] ?? "");
    if (!req.ctx) throw new UnauthorizedException();

    if (this.reflector.getAllAndOverride<boolean>(DEMO_ONLY, targets)) {
      const tenant = await this.db.query.tenants.findFirst({ columns: { demo: true }, where: eq(tenants.id, req.ctx.tenantId) });
      if (!tenant?.demo) throw new NotFoundException();
    }

    const roles = this.reflector.getAllAndOverride<string[]>(ROLES, targets);
    if (roles && req.ctx.role !== "admin" && !roles.includes(req.ctx.role)) throw new ForbiddenException();
    if (!roles && req.ctx.role === "adapter") throw new ForbiddenException("Not available to API keys");
    return true;
  }
}
