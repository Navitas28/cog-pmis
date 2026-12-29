import { ForbiddenException, Injectable, RequestMethod, type Type } from "@nestjs/common";
import { METHOD_METADATA } from "@nestjs/common/constants";
import { ModuleRef, Reflector } from "@nestjs/core";
import { can, MODULES, redact, type RedactionSpec } from "@pmis/shared";
import { REDACT } from "../common/redact";
import { ADAPTER_ONLY, DEMO_ONLY, PERMISSION, type PermissionRule, type RequestContext, SIGNED_IN, TEST_COMPANY_ONLY } from "../common/request-context";

// A handler takes the caller first and then what its route gives it.
type Handler = (ctx: RequestContext, ...args: never[]) => unknown;
type HandlerName<C> = { [K in keyof C]: C[K] extends Handler ? K : never }[keyof C] & string;
type Args<F> = F extends (ctx: RequestContext, ...args: infer A) => unknown ? A : never;
type Body<F> = F extends (...args: never[]) => infer R ? Wire<Awaited<R>> : never;
/** A value as JSON carries it: dates become text. */
type Wire<T> = T extends Date ? string : T extends (infer U)[] ? Wire<U>[] : T extends object ? { [K in keyof T]: Wire<T[K]> } : T;

/**
 * The assistant's only way to data (ADR 0044): it calls an endpoint of the API as the person asking and gets the body
 * their browser would get. The endpoint's own @Permission and @Redact apply, and its service filters by tenant and
 * project membership, so the assistant can never show what a screen would not. Only GET handlers can be called.
 */
@Injectable()
export class EndpointReader {
  constructor(
    private readonly modules: ModuleRef,
    private readonly reflector: Reflector,
  ) {}

  /** Whether this person may call the endpoint: the rules of AuthGuard, which a call from inside does not pass through. */
  allowed<C>(ctx: RequestContext, controller: Type<C>, name: HandlerName<C>): boolean {
    const targets = this.targets(controller, name);
    if (this.reflector.get<RequestMethod>(METHOD_METADATA, targets[0]) !== RequestMethod.GET) return false;
    if ([DEMO_ONLY, TEST_COMPANY_ONLY, ADAPTER_ONLY].some((k) => this.reflector.getAllAndOverride<boolean>(k, targets))) return false;
    const rule = this.reflector.getAllAndOverride<PermissionRule | undefined>(PERMISSION, targets);
    return rule ? can(ctx.access, rule.module, rule.action) : !!this.reflector.getAllAndOverride<boolean>(SIGNED_IN, targets);
  }

  /** Whether these records may be downloaded: where their module has an export right, the person needs it. */
  canExport<C>(ctx: RequestContext, controller: Type<C>, name: HandlerName<C>): boolean {
    const rule = this.reflector.getAllAndOverride<PermissionRule | undefined>(PERMISSION, this.targets(controller, name));
    const offered = MODULES.find((m) => m.key === rule?.module)?.actions as readonly string[] | undefined;
    return !rule || !offered?.includes("export") || can(ctx.access, rule.module, "export");
  }

  async read<C, K extends HandlerName<C>>(ctx: RequestContext, controller: Type<C>, name: K, ...args: Args<C[K]>): Promise<Body<C[K]>> {
    if (!this.allowed(ctx, controller, name)) throw new ForbiddenException("Your role does not allow this");
    const instance = this.modules.get(controller, { strict: false });
    const body = await (instance[name] as (...a: unknown[]) => unknown).call(instance, ctx, ...args);
    const spec = this.reflector.getAllAndOverride<RedactionSpec | undefined>(REDACT, this.targets(controller, name));
    return JSON.parse(JSON.stringify(spec ? redact(body, spec, ctx.access.fields) : body)) as Body<C[K]>;
  }

  private targets<C>(controller: Type<C>, name: HandlerName<C>): [() => unknown, Type<C>] {
    return [(controller.prototype as Record<string, () => unknown>)[name]!, controller];
  }
}
