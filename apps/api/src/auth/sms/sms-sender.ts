import { Inject, Logger, ServiceUnavailableException } from "@nestjs/common";
import { loadEnv } from "../../env";
import { Msg91SmsSender, msg91Config } from "./msg91";

/**
 * Sends one-time login codes by SMS (ADR 0016). Adapters only deliver; codes, expiry and limits live in OtpService.
 * `showsCode` is true only for the development adapter: the API then returns the code to the login screen,
 * because no SMS leaves the machine.
 */
export interface SmsSender {
  readonly name: string;
  readonly showsCode: boolean;
  /** Sends `code` to `phone` (E.164). Throws when the provider does not accept the message. */
  sendOtp(phone: string, code: string): Promise<void>;
}

export const SMS_SENDER = Symbol("SMS_SENDER");
export const InjectSmsSender = () => Inject(SMS_SENDER);

/** Development and tests: no SMS leaves the machine. The code goes to the API log and back to the login screen. */
export class DevSmsSender implements SmsSender {
  readonly name = "development";
  readonly showsCode = true;
  private readonly log = new Logger("DevSms");

  sendOtp(phone: string, code: string) {
    this.log.log(`One-time code for ${phone}: ${code} (development SMS adapter, nothing was sent)`);
    return Promise.resolve();
  }
}

/** Production without an SMS provider: phone login is unavailable, and says so, rather than showing codes. */
export class UnconfiguredSmsSender implements SmsSender {
  readonly name = "none";
  readonly showsCode = false;

  sendOtp(): Promise<void> {
    return Promise.reject(new ServiceUnavailableException("Sign-in by phone is not set up yet. Ask your company admin."));
  }
}

/**
 * MSG91 when its variables are set (all of them, or the API refuses to start); otherwise the development adapter,
 * except in production, where no code may ever be shown.
 */
export function smsSenderFromEnv(env: NodeJS.ProcessEnv = (loadEnv(), process.env)): SmsSender {
  const msg91 = msg91Config(env);
  if (msg91) return new Msg91SmsSender(msg91);
  if (env.NODE_ENV === "production") {
    new Logger("Sms").warn("No SMS provider is configured (MSG91_* variables); sign-in by phone is unavailable");
    return new UnconfiguredSmsSender();
  }
  return new DevSmsSender();
}
