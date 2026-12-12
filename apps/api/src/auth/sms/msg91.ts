import { Logger } from "@nestjs/common";
import type { SmsSender } from "./sms-sender";

/**
 * MSG91 SMS adapter (ADR 0016), through the v5 Flow API: one POST per code with the template and its variable.
 * The MSG91 template holds the DLT-registered text, its DLT template id and the sender id, as Indian rules require;
 * the code fills the template variable named by MSG91_OTP_VARIABLE ("otp" by default, so the text has ##otp##).
 */
export interface Msg91Config {
  authKey: string;
  templateId: string;
  senderId: string;
  otpVariable: string;
  url: string;
}

const REQUIRED = ["MSG91_AUTH_KEY", "MSG91_TEMPLATE_ID", "MSG91_SENDER_ID"] as const;
const FLOW_URL = "https://control.msg91.com/api/v5/flow";
const TIMEOUT_MS = 10_000;

/** The MSG91 settings, or null when none is set. Some but not all set is a mistake, so it throws. */
export function msg91Config(env: NodeJS.ProcessEnv): Msg91Config | null {
  const set = REQUIRED.filter((k) => env[k]);
  if (set.length === 0) return null;
  if (set.length < REQUIRED.length) {
    throw new Error(`MSG91 is partly configured: set ${REQUIRED.filter((k) => !env[k]).join(" and ")} as well, or none of ${REQUIRED.join(", ")}`);
  }
  return {
    authKey: env.MSG91_AUTH_KEY!,
    templateId: env.MSG91_TEMPLATE_ID!,
    senderId: env.MSG91_SENDER_ID!,
    otpVariable: env.MSG91_OTP_VARIABLE || "otp",
    url: FLOW_URL,
  };
}

export class Msg91SmsSender implements SmsSender {
  readonly name = "msg91";
  readonly showsCode = false;
  readonly canSend = true;
  private readonly log = new Logger("Msg91");

  constructor(
    private readonly config: Msg91Config,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async sendOtp(phone: string, code: string) {
    const res = await this.fetchFn(this.config.url, {
      method: "POST",
      headers: { authkey: this.config.authKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        template_id: this.config.templateId,
        sender: this.config.senderId,
        short_url: "0",
        // MSG91 takes the number with its country code and without the plus sign.
        recipients: [{ mobiles: phone.replace(/^\+/, ""), [this.config.otpVariable]: code }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as { type?: string; message?: string } | null;
    if (!res.ok || body?.type !== "success") {
      this.log.error(`MSG91 refused the message (HTTP ${res.status}): ${body?.message ?? "no response body"}`);
      throw new Error(`MSG91 refused the message: ${body?.message ?? `HTTP ${res.status}`}`);
    }
  }
}
