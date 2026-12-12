import { describe, expect, it } from "vitest";
import { DevEmailSender, emailConfigFromEnv, emailSenderFor, SmtpEmailSender, UnconfiguredEmailSender } from "./email-sender";

describe("email settings (ADR 0020)", () => {
  it("chooses the adapter from EMAIL_PROVIDER", () => {
    const smtp = emailSenderFor(emailConfigFromEnv({ EMAIL_PROVIDER: "smtp", SMTP_URL: "smtp://localhost:1035" }));
    expect(smtp).toBeInstanceOf(SmtpEmailSender);
    (smtp as SmtpEmailSender).close();
    expect(emailSenderFor(emailConfigFromEnv({ EMAIL_PROVIDER: "development" }))).toBeInstanceOf(DevEmailSender);
    expect(emailSenderFor(emailConfigFromEnv({}))).toBeInstanceOf(UnconfiguredEmailSender);
  });

  it("refuses settings that cannot work", () => {
    expect(() => emailConfigFromEnv({ EMAIL_PROVIDER: "smtp" })).toThrow(/needs SMTP_URL/);
    expect(() => emailConfigFromEnv({ EMAIL_PROVIDER: "smtp", SMTP_URL: "localhost:25" })).toThrow(/smtp:\/\//);
    expect(() => emailConfigFromEnv({ EMAIL_PROVIDER: "smtp", SMTP_URL: "smtps://u:p@mail.example.com", NODE_ENV: "production" })).toThrow(/EMAIL_FROM/);
    expect(() => emailConfigFromEnv({ EMAIL_PROVIDER: "development", NODE_ENV: "production" })).toThrow(/not allowed in production/);
    expect(() => emailConfigFromEnv({ EMAIL_PROVIDER: "sendgrid" })).toThrow(/must be smtp, development or none/);
    // A mail server without a provider is a forgotten setting, not a choice: refuse it, as SMS does with MSG91_*.
    expect(() => emailConfigFromEnv({ SMTP_URL: "smtps://u:p@mail.example.com" })).toThrow(/SMTP_URL is set but EMAIL_PROVIDER is not/);
    expect(emailConfigFromEnv({ EMAIL_PROVIDER: "none", SMTP_URL: "smtps://u:p@mail.example.com" })).toEqual({ provider: "none" });
  });

  it("fails a send when no provider is configured", async () => {
    await expect(new UnconfiguredEmailSender().send()).rejects.toThrow(/No email provider/);
  });
});
