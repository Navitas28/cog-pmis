import { Inject, Logger } from "@nestjs/common";
import type { AuthConfig } from "../auth-config";
import { Msg91SmsSender } from "./msg91";

/**
 * Sends one-time login codes by SMS (ADR 0016). Adapters only deliver; codes, expiry and limits live in OtpService.
 * `showsCode` is true only for the development adapter: the API then returns the code to the login screen,
 * because no SMS leaves the machine. `canSend` is false only when no provider is chosen: phone login is then off.
 */
export interface SmsSender {
  readonly name: string;
  readonly showsCode: boolean;
  readonly canSend: boolean;
  /** Sends `code` to `phone` (E.164). Throws when the provider does not accept the message. */
  sendOtp(phone: string, code: string): Promise<void>;
}

export const SMS_SENDER = Symbol("SMS_SENDER");
export const InjectSmsSender = () => Inject(SMS_SENDER);

/** Development and tests: no SMS leaves the machine. The code goes to the API log and back to the login screen. */
export class DevSmsSender implements SmsSender {
  readonly name = "development";
  readonly showsCode = true;
  readonly canSend = true;
  private readonly log = new Logger("DevSms");

  sendOtp(phone: string, code: string) {
    this.log.log(`One-time code for ${phone}: ${code} (development SMS adapter, nothing was sent)`);
    return Promise.resolve();
  }
}

/** No SMS provider chosen: phone login is unavailable, and says so, rather than showing codes. */
export class UnconfiguredSmsSender implements SmsSender {
  readonly name = "none";
  readonly showsCode = false;
  readonly canSend = false;

  sendOtp(): Promise<void> {
    return Promise.reject(new Error("No SMS provider is configured (SMS_PROVIDER)"));
  }
}

/** The adapter SMS_PROVIDER chose (authConfigFromEnv has checked the combination). */
export function smsSenderFor(config: AuthConfig): SmsSender {
  switch (config.smsProvider) {
    case "msg91":
      return new Msg91SmsSender(config.msg91!);
    case "development":
      new Logger("Sms").warn("SMS_PROVIDER=development: no SMS is sent and every sign-in code is shown on screen");
      return new DevSmsSender();
    case "none":
      new Logger("Sms").warn("No SMS provider is configured (SMS_PROVIDER); sign-in by phone is unavailable");
      return new UnconfiguredSmsSender();
  }
}
