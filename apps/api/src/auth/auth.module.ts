import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ApiKeyService } from "./api-key.service";
import { ApiKeysController } from "./api-keys.controller";
import { AuthController } from "./auth.controller";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { OtpService } from "./otp.service";
import { SMS_SENDER, smsSenderFromEnv } from "./sms/sms-sender";

@Module({
  controllers: [AuthController, ApiKeysController],
  providers: [
    AuthService,
    ApiKeyService,
    OtpService,
    { provide: SMS_SENDER, useFactory: () => smsSenderFromEnv() },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [ApiKeyService],
})
export class AuthModule {}
