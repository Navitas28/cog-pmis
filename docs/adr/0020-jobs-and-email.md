# ADR 0020 - Background jobs and email

Date: 2026-12-12. Status: accepted.

## Context

ADR 0001 chose pg-boss for background work, but nothing used it: the only background work, sending one-time codes, ran in an in-memory queue (shortcut 71, since paid back).
Phase F brings work that must not run inside a request and must not be lost: notifications by email, digests, reminders on a schedule, imports and exports.
How jobs are stored, who may create their tables, and the shape other modules code against are expensive to change once many features send jobs.
The product also has no way to send email yet.

## Decision

- **pg-boss in the API process.** `JobsModule` (`apps/api/src/jobs`) starts pg-boss with the Nest application and stops it on shutdown, giving jobs in progress 8 seconds to finish, inside the 10 second stop grace of Docker and compose.
  Workers run inside the API; there is no separate worker process yet. Every API instance works jobs unless `JOBS_WORKERS=false`.
- **The contract** other modules use, through the global `JobsService`:
  - `send(queue, payload, opts?)` queues a job and returns its id.
  - `work(queue, handler, options?)` runs `handler(payload, job)` for each job, one at a time; throwing fails the attempt. `options` set the queue's retry policy on top of the defaults, and the queue is brought to that policy at every start, so an option removed from the code goes back to the default.
  - `schedule(name, cron, payload?, opts?)` sends a job named `name` on a cron schedule (UTC unless `opts.tz`, for example `Asia/Kolkata`).
  - `drain()` runs every ready job on the queues this process works, including jobs those jobs send, until none is left, and throws if jobs are still ready after a minute; tests call it through `drainJobs(app)` in `apps/api/test/helpers.ts`.
- **Retries.** Every queue retries a failed job three times, waiting 30 to 60 s, 60 to 120 s and 120 to 240 s (backoff with jitter), then keeps it as `failed`. Completed and failed jobs are deleted 7 days after they finished.
  A job cut off by a restart stays active until its expiry (15 minutes) and is then retried, so handlers must be safe to run twice.
  These values are set in `DEFAULT_QUEUE_OPTIONS`, not left to pg-boss's defaults, so an upgrade cannot change them.
- **No secrets in payloads.** Payloads are stored in plain text, in the jobs table and its history. A job carries ids and looks up what it needs when it runs.
  Something that must travel (a one-time code) is sealed with `JobSecrets` (AES-256-GCM under `JOBS_ENCRYPTION_KEY`, bound to the id of what the job is about, so a sealed value copied into another job does not open) and carried under a name that does not look secret, such as `sealedCode`.
  `send` and `schedule` refuse payload keys that end in password, secret, token, API key, auth key, private key, credential or otp, at any depth.
- **Schema by migration.** pg-boss keeps its tables in the `pgboss` schema, created and upgraded by `npm run db:migrate` after the Drizzle migrations.
  The running API starts pg-boss with `migrate: false`, so it needs no rights beyond reading and writing those tables; it refuses to start if the schema is missing.
  Queues use pg-boss's shared job table, so creating a queue is a row, not a table.
- **Locked down on Supabase.** `pgboss` is not one of Supabase's exposed schemas, and the migration revokes every privilege on it and its tables, sequences and functions from `public`, `anon`, `authenticated` and `service_role`.
  Even if someone exposes the schema later, the Data API and its keys cannot read or write jobs. Our API connects as the owner.
  Revoking the schema's usage is what guards tables pg-boss adds in a later upgrade: without usage of the schema nothing inside it can be reached.
- **Email through a port.** `EmailSender.send({ to, subject, text, html })` (`apps/api/src/notify/email`) only delivers; what to send, to whom and when is decided by its callers, normally inside a job so a failed send is retried.
  Adapters: SMTP through nodemailer (any provider), development (logs only), and none (every send fails, so the job shows as failed rather than mail silently dropping).
- **Mailpit** in `docker compose` catches all email in development and tests (SMTP on 1035, inbox and API on http://localhost:8035).
  `npm run dev`, API tests and end-to-end tests send to it; `e2e/mailbox.ts` reads a mailbox through its API.
  Mailpit is shared by every checkout and run, so tests send to addresses unique to the run (`uniqueAddress`).
- The compose file names its project `cog-pmis`, so git worktrees share one set of services instead of clashing on ports.

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `JOBS_WORKERS` | `false` makes this process only send jobs, not run them (pg-boss's own maintenance and the cron scheduler still run in it) | `true` |
| `JOBS_POLL_SECONDS` | How often an idle worker looks for jobs (at least 0.5) | `2` |
| `EMAIL_PROVIDER` | `smtp`, `development` or `none` | `none`; `smtp` to Mailpit under `npm run dev` and in tests |
| `SMTP_URL` | SMTP server with credentials, for example `smtps://user:password@smtp.example.com:465` | `smtp://localhost:1035` under `npm run dev` |
| `JOBS_ENCRYPTION_KEY` | 32 random bytes in base64 (`openssl rand -base64 32`) that seal secrets in job payloads; the API refuses to start without it. The development key is refused in production. Changing the key makes sealed values in queued jobs unopenable: those jobs fail and are kept as failed | a fixed development key under `npm run dev` and in tests |
| `EMAIL_FROM` | Sender, for example `Cognecto PMIS <no-reply@example.com>`; required in production | `PMIS <no-reply@localhost>` |

`EMAIL_PROVIDER=development` is refused in production, and `SMTP_URL` without `EMAIL_PROVIDER` is refused everywhere, as `MSG91_*` without `SMS_PROVIDER` is (ADR 0016).

## Consequences

- Jobs survive restarts and failures, need no infrastructure beyond Postgres, and can be inspected with SQL on `pgboss.job`.
- Heavy jobs share CPU with requests. A separate worker process is the same code started with `JOBS_WORKERS=true` and web instances with `false`.
- pg-boss holds up to 4 database connections per API instance on top of the API's pool of 10, which counts against Supabase's connection limit.
- Failed jobs are visible only in the database and the API log (shortcut 72).
- One-time codes are sent by jobs on the `otp-sms` queue, their code sealed (ADR 0016).
