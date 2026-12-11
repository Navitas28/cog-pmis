import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC, ROLES } from "../common/request-context";
import { ApiKeyService } from "./api-key.service";
import { SESSION_COOKIE, verifySession } from "./session";

/** Global guard: every endpoint needs a session cookie or an adapter API key unless marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly apiKeys: ApiKeyService,
  ) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const targets = [ec.getHandler(), ec.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ec.switchToHttp().getRequest();
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    req.ctx = bearer ? await this.apiKeys.verify(bearer) : await verifySession(req.cookies?.[SESSION_COOKIE] ?? "");
    if (!req.ctx) throw new UnauthorizedException();

    const roles = this.reflector.getAllAndOverride<string[]>(ROLES, targets);
    if (roles && req.ctx.role !== "admin" && !roles.includes(req.ctx.role)) throw new ForbiddenException();
    if (!roles && req.ctx.role === "adapter") throw new ForbiddenException("Not available to API keys");
    return true;
  }
}
