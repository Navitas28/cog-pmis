import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { redact, type RedactionSpec } from "@pmis/shared";
import { map, type Observable } from "rxjs";
import type { RequestContext } from "./request-context";

export const REDACT = "redact";

/**
 * Declares where an endpoint's response holds sensitive records (field visibility, ADR 0019). The global
 * RedactInterceptor sets every field the caller's role does not see to null, so screens follow the API.
 * Example: @Redact({ "[]": "bill", "[].lines[]": "bill_line" }).
 */
export const Redact = (spec: RedactionSpec) => SetMetadata(REDACT, spec);

@Injectable()
export class RedactInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ec: ExecutionContext, next: CallHandler): Observable<unknown> {
    const spec = this.reflector.getAllAndOverride<RedactionSpec | undefined>(REDACT, [ec.getHandler(), ec.getClass()]);
    if (!spec) return next.handle();
    const ctx = ec.switchToHttp().getRequest().ctx as RequestContext | undefined;
    return next.handle().pipe(map((body: unknown) => redact(body, spec, ctx?.access.fields ?? [])));
  }
}
