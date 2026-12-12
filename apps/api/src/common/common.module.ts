import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AuditService } from "./audit.service";
import { RedactInterceptor } from "./redact";

@Global()
@Module({ providers: [AuditService, { provide: APP_INTERCEPTOR, useClass: RedactInterceptor }], exports: [AuditService] })
export class CommonModule {}
