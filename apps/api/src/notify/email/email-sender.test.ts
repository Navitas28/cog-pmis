import { describe, expect, it } from "vitest";
import { jobsConfigFromEnv } from "../../jobs/jobs-config";
import { assertNoSecrets } from "../../jobs/jobs.service";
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
  });

  it("fails a send when no provider is configured", async () => {
    await expect(new UnconfiguredEmailSender().send()).rejects.toThrow(/No email provider/);
  });
});

describe("job settings (ADR 0020)", () => {
  it("reads JOBS_WORKERS and JOBS_POLL_SECONDS", () => {
    expect(jobsConfigFromEnv({})).toEqual({ workers: true, pollingIntervalSeconds: 2 });
    expect(jobsConfigFromEnv({ JOBS_WORKERS: "false", JOBS_POLL_SECONDS: "0.5" })).toEqual({ workers: false, pollingIntervalSeconds: 0.5 });
    expect(() => jobsConfigFromEnv({ JOBS_WORKERS: "no" })).toThrow(/true or false/);
    expect(() => jobsConfigFromEnv({ JOBS_POLL_SECONDS: "0.1" })).toThrow(/at least 0.5/);
  });

  it("refuses payload keys that look like secrets, at any depth", () => {
    expect(() => assertNoSecrets({ billId: "b1", otpChallengeId: "c1", passedOn: true, recipients: [{ userId: "u1" }] })).not.toThrow();
    expect(() => assertNoSecrets({ access_token: "t" })).toThrow(/payload\.access_token/);
    expect(() => assertNoSecrets({ apiKey: "k" })).toThrow(/payload\.apiKey/);
    expect(() => assertNoSecrets({ items: [{ token: "t" }] })).toThrow(/payload\.items\[0\]\.token/);
  });
});
