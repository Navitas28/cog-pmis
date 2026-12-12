import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { eq, sql } from "drizzle-orm";
import type { QueueOptions } from "pg-boss";
import { InjectDb, type Db } from "../../common/db.module";
import { otpChallenges } from "../../db/schema";
import { JobSecrets } from "../../jobs/job-secrets";
import { DEFAULT_QUEUE_OPTIONS, JobsService, type JobInfo } from "../../jobs/jobs.service";
import { InjectSmsSender, type SmsSender } from "./sms-sender";

/** The job queue one-time codes are sent from (ADR 0016, ADR 0020). */
export const OTP_QUEUE = "otp-sms";

/**
 * The job payload. The code travels sealed (AES-256-GCM, bound to the challenge id), so `pgboss.job` never holds it in
 * plain text; the phone is not in it either, it is read from the challenge.
 */
export interface OtpJob {
  challengeId: string;
  sealedCode: string;
}

/**
 * Retry policy of the queue: three more attempts, waiting 5 to 10 s, 10 to 20 s and 20 to 40 s, all well inside the
 * five minutes a code works. A send active for a minute is taken as cut off (the MSG91 call times out long before) and
 * retried. Finished jobs, which hold only a sealed code that no longer works, are deleted after a day.
 */
export const OTP_QUEUE_POLICY: QueueOptions = { retryLimit: 3, retryDelay: 5, retryBackoff: true, retryDelayMax: 40, expireInSeconds: 60, deleteAfterSeconds: 24 * 3600 };

/** Replaces OTP_QUEUE_POLICY (tests retry without waiting). */
export const OTP_QUEUE_OPTIONS = Symbol("OTP_QUEUE_OPTIONS");

/**
 * Sends one-time codes in the background, as pg-boss jobs (ADR 0016), so the answer to "send me a code" never waits
 * on the SMS provider, a send survives a restart of the API, and a failed send is retried while the code can still be
 * used: every attempt first checks that the challenge is still the phone's latest, unused and unexpired.
 */
@Injectable()
export class OtpDelivery implements OnModuleInit {
  private readonly log = new Logger(OtpDelivery.name);

  constructor(
    @InjectDb() private readonly db: Db,
    @InjectSmsSender() private readonly sms: SmsSender,
    private readonly jobs: JobsService,
    private readonly secrets: JobSecrets,
    @Inject(OTP_QUEUE_OPTIONS) private readonly policy: QueueOptions,
  ) {}

  async onModuleInit() {
    await this.jobs.work<OtpJob>(OTP_QUEUE, (job, info) => this.attempt(job, info), this.policy);
  }

  /**
   * Queues the code of a challenge for sending. Called for challenges that were not sent too (a number without an
   * account), so every answer does the same work; the job then finds nothing to send.
   */
  async deliver(challengeId: string, code: string) {
    await this.jobs.send<OtpJob>(OTP_QUEUE, { challengeId, sealedCode: this.secrets.seal(code, challengeId) });
  }

  /** One attempt. Returns when there is nothing (more) to send; throws when the provider failed, so it is retried. */
  private async attempt({ challengeId, sealedCode }: OtpJob, job: JobInfo) {
    const challenge = await this.challenge(challengeId);
    if (!challenge?.sent) return;
    const who = maskPhone(challenge.phone);
    if (!challenge.current) {
      if (job.retryCount > 0) this.log.log(`Stopped sending a code to ${who}: it was used, has expired or a newer one was asked for`);
      return;
    }
    let code: string;
    try {
      code = this.secrets.open(sealedCode, challengeId);
    } catch (e) {
      // Another JOBS_ENCRYPTION_KEY or a changed payload: the job fails, so it stays visible as failed in pgboss.job;
      // the person asks again.
      this.log.error(`Could not send a code to ${who}: ${(e as Error).message}`);
      throw e;
    }
    try {
      await this.sms.sendOtp(challenge.phone, code);
      if (job.retryCount > 0) this.log.log(`Sent the code to ${who} through ${this.sms.name} on attempt ${job.retryCount + 1}`);
    } catch (e) {
      const last = job.retryCount >= (this.policy.retryLimit ?? DEFAULT_QUEUE_OPTIONS.retryLimit ?? 0);
      const message = `Could not send a code to ${who} through ${this.sms.name} (attempt ${job.retryCount + 1})${last ? ", giving up" : ", trying again"}: ${String(e)}`;
      if (last) this.log.error(message);
      else this.log.warn(message);
      // pg-boss keeps the error of a failed attempt in pgboss.job; the provider's own error may repeat the number, so
      // it goes to the log above and is not attached here.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(`The SMS provider ${this.sms.name} did not take the code (attempt ${job.retryCount + 1})`);
    }
  }

  /** The challenge's phone, whether a code was sent for it, and whether it is still the phone's latest, unused and unexpired. */
  private async challenge(id: string) {
    const [row] = await this.db
      .select({
        phone: otpChallenges.phone,
        sent: otpChallenges.sent,
        current: sql<boolean>`${otpChallenges.consumedAt} is null and ${otpChallenges.expiresAt} > now() and not exists (
          select 1 from otp_challenges newer where newer.phone = ${otpChallenges.phone} and newer.created_at > ${otpChallenges.createdAt})`,
      })
      .from(otpChallenges)
      .where(eq(otpChallenges.id, id));
    return row ?? null;
  }
}

/** The number with all but its last four digits hidden, for logs. */
export function maskPhone(phone: string) {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}${"*".repeat(Math.max(0, phone.length - 7))}${phone.slice(-4)}`;
}
