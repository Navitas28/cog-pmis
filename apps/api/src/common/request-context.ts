import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import { type Access, type Action, isSystemRole, type ModuleKey, SYSTEM_ROLES } from "@pmis/shared";

/** Who is calling, as the session cookie or API key says. Resolved from them, never from request input (ADR 0002). */
export interface Caller {
  tenantId: string;
  identityId: string | null;
  membershipId: string | null;
  /** Role key of the membership, or "adapter" for API keys. */
  role: string;
  /** ui for browser sessions, adapter for API keys. */
  source: "ui" | "adapter";
}

/** The caller with what their role allows, loaded on every request (ADR 0019). */
export interface RequestContext extends Caller {
  access: Access;
}

export const Ctx = createParamDecorator((_: unknown, ec: ExecutionContext): RequestContext => {
  const req = ec.switchToHttp().getRequest();
  return req.ctx;
});

/** Adapters act only where an endpoint lets them, and never see sensitive fields. */
export const ADAPTER_ACCESS: Access = { role: { key: "adapter", name: null, system: true }, allProjects: true, permissions: {}, fields: [] };

/** The access of a system role as seeded, for code that acts without a request (scripts, tests). */
export function systemAccess(key: string): Access {
  if (!isSystemRole(key)) throw new Error(`Not a system role: ${key}`);
  const def = SYSTEM_ROLES[key];
  return { role: { key, name: null, system: true }, allProjects: def.allProjects, permissions: def.permissions, fields: def.fields };
}

export const IS_PUBLIC = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSION = "permission";
export interface PermissionRule {
  module: ModuleKey;
  action: Action;
  /** API keys may call the endpoint too. */
  adapter: boolean;
}
/** Restricts an endpoint to roles with the action on the module (domain model 5, layer 3). */
export const Permission = (module: ModuleKey, action: Action, opts: { adapter?: boolean } = {}) =>
  SetMetadata(PERMISSION, { module, action, adapter: !!opts.adapter } satisfies PermissionRule);

export const SIGNED_IN = "signedIn";
/** Open to every signed-in person, whatever their role: their own data, or data the service filters itself. */
export const SignedIn = () => SetMetadata(SIGNED_IN, true);

export const ADAPTER_ONLY = "adapterOnly";
/** Only API keys call this endpoint (the Photon intake); people never do. */
export const AdapterOnly = () => SetMetadata(ADAPTER_ONLY, true);

export const DEMO_ONLY = "demoOnly";
/** Marks a demo tool. For tenants that are not demo tenants the endpoint answers 404 before any role check, as if it were not there. */
export const DemoOnly = () => SetMetadata(DEMO_ONLY, true);

export const TEST_COMPANY_ONLY = "testCompanyOnly";
/**
 * Marks a help module endpoint (ADR 0028). For companies that are not test companies the endpoint answers 404 before
 * any role check, as if it were not there.
 */
export const TestCompanyOnly = () => SetMetadata(TEST_COMPANY_ONLY, true);
