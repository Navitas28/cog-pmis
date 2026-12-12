import { Inject, Logger } from "@nestjs/common";
import { createTransport, type Transporter } from "nodemailer";

/** One email. `text` is always sent; `html` is the formatted alternative mail programs show when they can. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Sends email (ADR 0020). Adapters only deliver: who gets what, and when, is decided by the caller.
 * `send` throws when the server does not accept the message, so a job sending it is retried.
 */
export interface EmailSender {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_SENDER = Symbol("EMAIL_SENDER");
export const InjectEmailSender = () => Inject(EMAIL_SENDER);

export type EmailConfig =
  | { provider: "smtp"; url: string; from: string }
  | { provider: "development"; from: string }
  | { provider: "none" };

const DEFAULT_FROM = "PMIS <no-reply@localhost>";

/**
 * EMAIL_PROVIDER: `smtp` (SMTP_URL, for example smtps://user:password@smtp.example.com:465, and EMAIL_FROM),
 * `development` (logs only) or unset (no email: sending fails). Throws on a combination that cannot work, or SMTP_URL
 * without EMAIL_PROVIDER, so the API refuses to start.
 */
export function emailConfigFromEnv(env: NodeJS.ProcessEnv): EmailConfig {
  const provider = (env.EMAIL_PROVIDER ?? "").trim();
  const from = env.EMAIL_FROM?.trim() || DEFAULT_FROM;
  switch (provider) {
    case "smtp": {
      const url = env.SMTP_URL?.trim();
      if (!url) throw new Error("EMAIL_PROVIDER=smtp needs SMTP_URL, for example smtps://user:password@smtp.example.com:465");
      if (!/^smtps?:\/\//.test(url)) throw new Error("SMTP_URL must start with smtp:// or smtps://");
      if (env.NODE_ENV === "production" && !env.EMAIL_FROM?.trim()) throw new Error("EMAIL_PROVIDER=smtp needs EMAIL_FROM in production");
      return { provider, url, from };
    }
    case "development":
      if (env.NODE_ENV === "production") throw new Error("EMAIL_PROVIDER=development is not allowed in production");
      return { provider, from };
    case "":
      if (env.SMTP_URL?.trim()) throw new Error("SMTP_URL is set but EMAIL_PROVIDER is not: set EMAIL_PROVIDER=smtp to send email, or none");
      return { provider: "none" };
    case "none":
      return { provider: "none" };
    default:
      throw new Error(`EMAIL_PROVIDER must be smtp, development or none, not "${provider}"`);
  }
}

/** Development: nothing leaves the machine. The message goes to the API log. */
export class DevEmailSender implements EmailSender {
  readonly name = "development";
  private readonly log = new Logger("DevEmail");

  send({ to, subject, text }: EmailMessage) {
    this.log.log(`Email to ${to}: "${subject}" (development email adapter, nothing was sent)\n${text}`);
    return Promise.resolve();
  }
}

/** No provider chosen: every send fails, so the job that tried shows as failed instead of silently dropping mail. */
export class UnconfiguredEmailSender implements EmailSender {
  readonly name = "none";

  send(): Promise<void> {
    return Promise.reject(new Error("No email provider is configured (EMAIL_PROVIDER)"));
  }
}

/** Any SMTP server, through nodemailer: a mail provider in production, Mailpit in development and tests. */
export class SmtpEmailSender implements EmailSender {
  readonly name = "smtp";
  private readonly transport: Transporter;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(url, {});
  }

  async send({ to, subject, text, html }: EmailMessage) {
    await this.transport.sendMail({ from: this.from, to, subject, text, html });
  }

  close() {
    this.transport.close();
  }
}

export function emailSenderFor(config: EmailConfig): EmailSender {
  switch (config.provider) {
    case "smtp":
      return new SmtpEmailSender(config.url, config.from);
    case "development":
      new Logger("Email").warn("EMAIL_PROVIDER=development: no email is sent, messages go to the log");
      return new DevEmailSender();
    case "none":
      new Logger("Email").warn("No email provider is configured (EMAIL_PROVIDER); sending email fails");
      return new UnconfiguredEmailSender();
  }
}
