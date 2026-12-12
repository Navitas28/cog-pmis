import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ApiKeyService } from "./api-key.service";
import { ApiKeysController } from "./api-keys.controller";
import { AuthController } from "./auth.controller";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { OtpService } from "./otp.service";
import { loadEnv } from "../env";
import { AUTH_CONFIG, type AuthConfig, authConfigFromEnv } from "./auth-config";
import { OTP_QUEUE_OPTIONS, OTP_QUEUE_POLICY, OtpDelivery } from "./sms/otp-delivery";
import { SMS_SENDER, smsSenderFor } from "./sms/sms-sender";

@Module({
  controllers: [AuthController, ApiKeysController],
  providers: [
    AuthService,
    ApiKeyService,
    OtpService,
    OtpDelivery,
    { provide: OTP_QUEUE_OPTIONS, useValue: OTP_QUEUE_POLICY },
    // Checked when the API starts: an invalid sign-in configuration stops it (ADR 0016).
    { provide: AUTH_CONFIG, useFactory: () => (loadEnv(), authConfigFromEnv(process.env)) },
    { provide: SMS_SENDER, useFactory: (config: AuthConfig) => smsSenderFor(config), inject: [AUTH_CONFIG] },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [ApiKeyService],
})
export class AuthModule {}
