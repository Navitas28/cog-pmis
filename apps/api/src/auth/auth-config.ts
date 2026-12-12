import { Inject } from "@nestjs/common";
import { msg91Config, type Msg91Config } from "./sms/msg91";
import { sessionSecretFromEnv } from "./session";

/**
 * Sign-in settings from the environment (ADR 0016), checked once when the API starts: an invalid combination throws,
 * so the API refuses to start rather than run with a login that is open or silently broken.
 *
 * - SMS_PROVIDER: `msg91` sends codes through MSG91 (all MSG91_* variables needed); `development` sends nothing and
 *   shows every code on screen (never in production); `none` or unset turns phone login off (it answers 503).
 * - DEMO_LOGIN_CODES: `true` shows the codes of phones that belong to demo tenants only on screen; off by default.
 * - SESSION_SECRET: required, at least 32 characters, except in explicit development mode (SMS_PROVIDER=development).
 */
export interface AuthConfig {
  smsProvider: SmsProviderChoice;
  msg91: Msg91Config | null;
  demoLoginCodes: boolean;
}

export const SMS_PROVIDERS = ["msg91", "development", "none"] as const;
export type SmsProviderChoice = (typeof SMS_PROVIDERS)[number];

export const AUTH_CONFIG = Symbol("AUTH_CONFIG");
export const InjectAuthConfig = () => Inject(AUTH_CONFIG);

const isProvider = (v: string): v is SmsProviderChoice => (SMS_PROVIDERS as readonly string[]).includes(v);

export function authConfigFromEnv(env: NodeJS.ProcessEnv): AuthConfig {
  const raw = env.SMS_PROVIDER?.trim() || undefined;
  if (raw !== undefined && !isProvider(raw)) throw new Error(`SMS_PROVIDER must be one of ${SMS_PROVIDERS.join(", ")}, not "${raw}"`);
  const choice = raw as SmsProviderChoice | undefined;
  // Throws on a partial MSG91 configuration, whatever the provider.
  const msg91 = msg91Config(env);
  if (choice === "msg91" && !msg91) throw new Error("SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY, MSG91_TEMPLATE_ID and MSG91_SENDER_ID");
  if (choice === undefined && msg91) throw new Error("MSG91_* variables are set but SMS_PROVIDER is not: set SMS_PROVIDER=msg91 to send codes, or none");
  if (choice === "development" && env.NODE_ENV === "production") {
    throw new Error("SMS_PROVIDER=development shows every sign-in code on screen and is refused when NODE_ENV=production");
  }

  const demo = env.DEMO_LOGIN_CODES?.trim() || "false";
  if (demo !== "true" && demo !== "false") throw new Error(`DEMO_LOGIN_CODES must be true or false, not "${env.DEMO_LOGIN_CODES}"`);

  sessionSecretFromEnv(env);
  return { smsProvider: choice ?? "none", msg91: choice === "msg91" ? msg91 : null, demoLoginCodes: demo === "true" };
}
