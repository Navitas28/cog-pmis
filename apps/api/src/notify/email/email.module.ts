import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { EMAIL_SENDER, emailConfigFromEnv, emailSenderFor, SmtpEmailSender, type EmailSender } from "./email-sender";

/** The email adapter EMAIL_PROVIDER chose (ADR 0020). Global, so any module can inject EMAIL_SENDER. */
@Global()
@Module({
  providers: [{ provide: EMAIL_SENDER, useFactory: () => emailSenderFor(emailConfigFromEnv(process.env)) }],
  exports: [EMAIL_SENDER],
})
export class EmailModule implements OnApplicationShutdown {
  constructor(@Inject(EMAIL_SENDER) private readonly sender: EmailSender) {}

  onApplicationShutdown() {
    if (this.sender instanceof SmtpEmailSender) this.sender.close();
  }
}
