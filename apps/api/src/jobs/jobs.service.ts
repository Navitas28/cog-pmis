import { Inject, Injectable, Logger, type BeforeApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { PgBoss, type ConstructorOptions, type DrainResult, type QueueOptions, type ScheduleOptions, type SendOptions } from "pg-boss";
import { JOBS_SCHEMA, type JobsConfig } from "./jobs-config";

export const JOBS_CONFIG = Symbol("JOBS_CONFIG");
export const JOBS_BOSS_OPTIONS = Symbol("JOBS_BOSS_OPTIONS");

/** What a handler learns about the job it runs, besides the payload. */
export interface JobInfo {
  id: string;
  queue: string;
  /** 0 on the first attempt, 1 on the first retry, and so on. */
  retryCount: number;
}

/** Runs one job. Throwing fails this attempt; the job is retried by its queue's policy, then kept as failed. */
export type JobHandler<T> = (payload: T, job: JobInfo) => Promise<void>;

/**
 * Policy every queue starts with: three retries, waiting 30 to 60 s, 60 to 120 s and 120 to 240 s (backoff with
 * jitter), then failed. A job active for 15 minutes is taken as cut off and retried. Completed and failed jobs are
 * deleted 7 days after they finished. Set here rather than left to pg-boss's defaults, so an upgrade cannot change
 * them. `work(queue, handler, options)` can set a queue's own.
 */
export const DEFAULT_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: 15 * 60,
  deleteAfterSeconds: 7 * 24 * 3600,
} satisfies QueueOptions;

/**
 * Key names a payload must not use, because payloads are stored in plain text in the jobs tables and their history:
 * a job holds ids and looks the secret up when it runs, or carries it encrypted under another name (ADR 0020).
 */
const SECRET_ENDINGS = ["password", "passwd", "passphrase", "secret", "token", "apikey", "authkey", "privatekey", "credential", "credentials", "otp"];
const looksSecret = (key: string) => {
  const k = key.toLowerCase().replace(/[^a-z]/g, "");
  return SECRET_ENDINGS.some((end) => k.endsWith(end));
};

export function assertNoSecrets(value: unknown, path = "payload"): void {
  if (value === null || typeof value !== "object") return;
  for (const [key, inner] of Object.entries(value)) {
    if (looksSecret(key)) {
      throw new Error(`Job ${path}.${key} looks like a secret: job payloads are stored in plain text, so send an id instead (ADR 0020)`);
    }
    assertNoSecrets(inner, Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`);
  }
}

/**
 * Background jobs on pg-boss (ADR 0020), in the API process. Jobs live in the database, so they survive a restart,
 * are retried on failure and can be inspected in one place.
 * Any module may call these before the queue has started: every call waits for it.
 */
@Injectable()
export class JobsService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly log = new Logger("Jobs");
  private readonly boss: PgBoss;
  private started: Promise<PgBoss> | null = null;
  /** Set once shutdown begins: a stopped pg-boss has closed its pool and is not started again. */
  private stopped = false;
  /** Queues created (or brought to their options) by this process. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    @Inject(JOBS_CONFIG) private readonly config: JobsConfig,
    @Inject(JOBS_BOSS_OPTIONS) options: ConstructorOptions,
  ) {
    this.boss = new PgBoss(options);
    // pg-boss emits "error" for failures in its own background work; without a listener Node would stop the process.
    this.boss.on("error", (e) => this.log.error(`pg-boss: ${e.message}`));
    this.boss.on("warning", (w) => this.log.warn(`pg-boss: ${w.message}`));
  }

  async onModuleInit() {
    await this.ready();
  }

  async beforeApplicationShutdown() {
    this.stopped = true;
    if (!this.started) return;
    // A start that failed left nothing running.
    if (!(await this.started.then(() => true, () => false))) return;
    // Jobs in progress get 8 seconds to finish, inside the 10 second stop grace of Docker and compose; one cut off
    // is retried by the next process (it is still active in the database until its expiry).
    this.log.log("Stopping job workers ...");
    const begun = Date.now();
    await this.boss.stop({ graceful: true, timeout: 8_000 });
    this.log.log(`Job workers stopped in ${Date.now() - begun} ms`);
  }

  /** Queues `payload` on `queue` and returns the job id. The payload must not hold secrets (`assertNoSecrets`). */
  async send<T extends object>(queue: string, payload: T, opts?: SendOptions): Promise<string> {
    assertNoSecrets(payload);
    const boss = await this.ready();
    await this.queue(queue);
    const id = await boss.send(queue, payload, opts);
    if (!id) throw new Error(`Job on ${queue} was not queued (a singleton or throttle option kept it out)`);
    return id;
  }

  /**
   * Runs `handler` for every job on `queue`, one at a time, in this process. `options` set the queue's retry policy
   * on top of DEFAULT_QUEUE_OPTIONS; the queue is brought to that policy every time, so an option removed from the
   * code goes back to the default. With JOBS_WORKERS=false only the queue is created and its policy set.
   */
  async work<T extends object>(queue: string, handler: JobHandler<T>, options?: QueueOptions): Promise<void> {
    const boss = await this.ready();
    await this.queue(queue, options ?? {});
    if (!this.config.workers) return;
    await boss.work<T>(queue, { batchSize: 1, pollingIntervalSeconds: this.config.pollingIntervalSeconds }, async (jobs) => {
      for (const job of jobs) await handler(job.data, { id: job.id, queue, retryCount: job.retryCount });
    });
  }

  /**
   * Sends a job named `name` (also its queue) on a cron schedule, `payload` as its data. Calling it again replaces the
   * schedule. Times are UTC unless `opts.tz` says otherwise, for example "Asia/Kolkata".
   */
  async schedule<T extends object>(name: string, cron: string, payload?: T, opts?: ScheduleOptions): Promise<void> {
    if (payload) assertNoSecrets(payload);
    const boss = await this.ready();
    await this.queue(name);
    await boss.schedule(name, cron, payload ?? null, opts);
  }

  /**
   * Runs every job that is ready on the queues this process works (`work`), including jobs those jobs send, until
   * none is left, and says how many ran and failed. Retries waiting out a delay are not ready, and with
   * JOBS_WORKERS=false nothing runs. Throws if jobs are still ready after a minute. For tests (`drainJobs` in
   * test/helpers.ts).
   */
  async drain(queue?: string): Promise<DrainResult> {
    const boss = await this.ready();
    const options = { timeoutSeconds: 60 };
    const result = await (queue ? boss.drain(queue, options) : boss.drain(options));
    if (result.timedOut) throw new Error(`Jobs were still ready after ${options.timeoutSeconds} s of draining (${result.processed} ran)`);
    return result;
  }

  /** The job as stored: its state, attempts and when a retry starts. Null once it is deleted. */
  async find(queue: string, id: string) {
    const boss = await this.ready();
    const [job] = await boss.findJobs(queue, { id });
    return job ?? null;
  }

  /** Cancels a job that has not finished, so a pending retry never runs. A finished or deleted job is left as it is. */
  async cancel(queue: string, id: string): Promise<void> {
    const boss = await this.ready();
    await boss.cancel(queue, id);
  }

  private ready(): Promise<PgBoss> {
    if (this.stopped) return Promise.reject(new Error("Background jobs have stopped: the API is shutting down"));
    this.started ??= this.boss.start().then(
      (b) => b,
      (e: Error) => {
        throw new Error(`Background jobs could not start: ${e.message}. Run npm run db:migrate to install the ${JOBS_SCHEMA} schema.`, {
          cause: e,
        });
      },
    );
    return this.started;
  }

  /** Creates the queue if it is new; with `options`, also brings it to DEFAULT_QUEUE_OPTIONS plus those. */
  private queue(name: string, options?: QueueOptions): Promise<void> {
    const known = this.queues.get(name);
    if (known && !options) return known;
    const run = (async () => {
      await known?.catch(() => undefined);
      await this.boss.createQueue(name, DEFAULT_QUEUE_OPTIONS);
      if (options) await this.boss.updateQueue(name, { ...DEFAULT_QUEUE_OPTIONS, ...options });
    })();
    this.queues.set(name, run);
    run.catch(() => this.queues.delete(name));
    return run;
  }
}
