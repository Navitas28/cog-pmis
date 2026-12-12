import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AuditService } from "./audit.service";
import { EntityRefs } from "./entity-refs";
import { RedactInterceptor } from "./redact";

@Global()
@Module({ providers: [AuditService, EntityRefs, { provide: APP_INTERCEPTOR, useClass: RedactInterceptor }], exports: [AuditService, EntityRefs] })
export class CommonModule {}
