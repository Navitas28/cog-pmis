import type { INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mailbox, uniqueAddress, waitForEmails } from "../../../e2e/mailbox";
import { bossOptions, JOBS_SCHEMA } from "../src/jobs/jobs-config";
import { JobsService } from "../src/jobs/jobs.service";
import { EMAIL_SENDER, type EmailSender } from "../src/notify/email/email-sender";
import { createTestApp, drainJobs } from "./helpers";

/** Background jobs and email (ADR 0020), on the test database and the local Mailpit. */
describe("background jobs and email", () => {
  let app: INestApplication;
  let jobs: JobsService;
  const queue = (label: string) => `test-${label}-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    app = await createTestApp();
    jobs = app.get(JobsService);
  });

  afterAll(async () => {
    await app.close();
  });

  it("runs a queued job and retries it after a failure", async () => {
    const name = queue("retry");
    const seen: { n: number; retryCount: number }[] = [];
    await jobs.work<{ n: number }>(
      name,
      async (payload, job) => {
        seen.push({ n: payload.n, retryCount: job.retryCount });
        if (job.retryCount === 0) throw new Error("first attempt fails");
      },
      { retryLimit: 2, retryDelay: 0, retryBackoff: false },
    );
    const id = await jobs.send(name, { n: 7 });

    const result = await drainJobs(app);

    expect(seen).toEqual([
      { n: 7, retryCount: 0 },
      { n: 7, retryCount: 1 },
    ]);
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect((await jobs.find(name, id))?.state).toBe("completed");
  });

  it("keeps a job that keeps failing as failed once its retries are used up", async () => {
    const name = queue("fail");
    let attempts = 0;
    await jobs.work(
      name,
      async () => {
        attempts++;
        throw new Error("always fails");
      },
      { retryLimit: 1, retryDelay: 0, retryBackoff: false },
    );
    const id = await jobs.send(name, { n: 1 });
    await drainJobs(app);
    expect(attempts).toBe(2);
    expect((await jobs.find(name, id))?.state).toBe("failed");
  });

  it("keeps queued jobs across a restart: a job sent before a stop runs in the next process", async () => {
    const name = queue("restart");
    const before = new JobsService({ workers: false, pollingIntervalSeconds: 2 }, bossOptions(false));
    const id = await before.send(name, { report: "r-1" });
    await before.beforeApplicationShutdown();
    // A stopped service has closed its connections and is not started again.
    await expect(before.send(name, { report: "r-2" })).rejects.toThrow(/stopped/);

    const after = new JobsService({ workers: true, pollingIntervalSeconds: 2 }, bossOptions(false));
    try {
      const ran: string[] = [];
      await after.work<{ report: string }>(name, async (payload) => {
        ran.push(payload.report);
      });
      await after.drain();
      expect(ran).toEqual(["r-1"]);
      expect((await after.find(name, id))?.state).toBe("completed");
    } finally {
      await after.beforeApplicationShutdown();
    }
  });

  it("drains jobs that jobs send", async () => {
    const first = queue("chain-a");
    const second = queue("chain-b");
    const ran: string[] = [];
    await jobs.work<{ step: string }>(first, async (p) => {
      ran.push(p.step);
      await jobs.send(second, { step: "second" });
    });
    await jobs.work<{ step: string }>(second, async (p) => {
      ran.push(p.step);
    });
    await jobs.send(first, { step: "first" });
    await drainJobs(app);
    expect(ran).toEqual(["first", "second"]);
  });

  it("refuses a payload that looks like it holds a secret", async () => {
    await expect(jobs.send(queue("secret"), { phone: "+919845012345", otp: "123456" })).rejects.toThrow(/looks like a secret/);
    await expect(jobs.send(queue("secret"), { user: { password: "x" } })).rejects.toThrow(/payload\.user\.password/);
  });

  it("stores a schedule", async () => {
    const name = queue("cron");
    await jobs.schedule(name, "0 7 * * *", { digest: "daily" }, { tz: "Asia/Kolkata" });
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const { rows } = await db.query(`select cron, data, options->>'tz' as tz from ${JOBS_SCHEMA}.schedule where name = $1`, [name]);
      expect(rows).toEqual([{ cron: "0 7 * * *", data: { digest: "daily" }, tz: "Asia/Kolkata" }]);
    } finally {
      // No schedule left firing into a queue nobody works.
      await db.query(`delete from ${JOBS_SCHEMA}.schedule where name = $1`, [name]);
      await db.end();
    }
  });

  it("sends an email through the port that arrives in Mailpit", async () => {
    const to = uniqueAddress("port");
    await app.get<EmailSender>(EMAIL_SENDER).send({ to, subject: "Bill 4 approved", text: "Bill 4 is approved.", html: "<p>Bill 4 is <b>approved</b>.</p>" });
    const [mail] = await waitForEmails(to);
    expect(mail).toMatchObject({ to: [to], from: "no-reply@pmis.test", subject: "Bill 4 approved" });
    expect(mail.text.trim()).toBe("Bill 4 is approved.");
    expect(mail.html).toContain("<b>approved</b>");
  });

  it("sends an email from a background job", async () => {
    const name = queue("email");
    const to = uniqueAddress("job");
    const email = app.get<EmailSender>(EMAIL_SENDER);
    await jobs.work<{ to: string }>(name, (p) => email.send({ to: p.to, subject: "Weekly digest", text: "Nothing new." }));
    await jobs.send(name, { to });
    await drainJobs(app);
    // The worker polling in the background may have sent it before the drain did; either way exactly once.
    expect((await waitForEmails(to)).map((m) => m.subject)).toEqual(["Weekly digest"]);
    expect(await mailbox(to)).toHaveLength(1);
  });
});
