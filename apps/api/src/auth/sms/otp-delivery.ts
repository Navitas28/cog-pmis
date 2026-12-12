import { Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import { InjectSmsSender, type SmsSender } from "./sms-sender";

export interface OtpMessage {
  phone: string;
  code: string;
  /** False once the code can no longer be used (signed in, expired, replaced): a retry then stops. */
  stillWanted: () => Promise<boolean>;
}

/**
 * Delivers one-time codes in the background (ADR 0016), so the answer to "send me a code" never waits on the SMS
 * provider and looks the same whether or not the number has an account. A failed send is logged and retried a few
 * times while the code is still usable. In memory on purpose: a code lives five minutes, and a durable job would keep
 * the plain code at rest; after a restart the person asks for a new code.
 */
@Injectable()
export class OtpDelivery implements OnApplicationShutdown {
  private readonly log = new Logger(OtpDelivery.name);
  /** Waits before the second and third attempt; well inside the five minutes a code works. */
  retryDelaysMs = [5_000, 30_000];
  private readonly pending = new Set<Promise<void>>();
  private closed = false;

  constructor(@InjectSmsSender() private readonly sms: SmsSender) {}

  deliver(message: OtpMessage) {
    const run = this.attempts(message).finally(() => this.pending.delete(run));
    this.pending.add(run);
  }

  /** Resolves when every delivery started so far has finished (tests). */
  async idle() {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  onApplicationShutdown() {
    this.closed = true;
  }

  private async attempts({ phone, code, stillWanted }: OtpMessage) {
    const who = maskPhone(phone);
    for (let attempt = 0; ; attempt++) {
      try {
        await this.sms.sendOtp(phone, code);
        if (attempt > 0) this.log.log(`Sent the code to ${who} through ${this.sms.name} on attempt ${attempt + 1}`);
        return;
      } catch (e) {
        const delay = this.retryDelaysMs[attempt];
        if (delay === undefined) {
          this.log.error(`Could not send a code to ${who} through ${this.sms.name} after ${attempt + 1} attempts: ${String(e)}`);
          return;
        }
        this.log.warn(`Could not send a code to ${who} through ${this.sms.name} (attempt ${attempt + 1}), trying again: ${String(e)}`);
        await new Promise((resolve) => setTimeout(resolve, delay).unref());
        try {
          if (this.closed || !(await stillWanted())) return;
        } catch (check) {
          this.log.error(`Gave up sending a code to ${who}: ${String(check)}`);
          return;
        }
      }
    }
  }
}

/** The number with all but its last four digits hidden, for logs. */
export function maskPhone(phone: string) {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}${"*".repeat(Math.max(0, phone.length - 7))}${phone.slice(-4)}`;
}
