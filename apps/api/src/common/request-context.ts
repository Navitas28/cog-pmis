import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import type { RoleKey } from "@pmis/shared";

/** Who is calling. Resolved from the session cookie or API key, never from request input (ADR 0002). */
export interface RequestContext {
  tenantId: string;
  identityId: string | null;
  membershipId: string | null;
  role: RoleKey | "adapter";
  /** ui for browser sessions, adapter for API keys. */
  source: "ui" | "adapter";
}

export const Ctx = createParamDecorator((_: unknown, ec: ExecutionContext): RequestContext => {
  const req = ec.switchToHttp().getRequest();
  return req.ctx;
});

export const IS_PUBLIC = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = "roles";
/** Restricts an endpoint to the given roles. Admin always passes. */
export const Roles = (...roles: (RoleKey | "adapter")[]) => SetMetadata(ROLES, roles);

export const DEMO_ONLY = "demoOnly";
/** Marks a demo tool. For tenants that are not demo tenants the endpoint answers 404 before any role check, as if it were not there. */
export const DemoOnly = () => SetMetadata(DEMO_ONLY, true);
