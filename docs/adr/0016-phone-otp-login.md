# ADR 0016 - Phone login with one-time codes and the SMS adapter

Date: 2026-12-12. Status: accepted.

## Context

Login was email and password for everyone (shortcut 1).
Site staff work from phones, often share devices and forget passwords; contractors in India expect a one-time code by SMS.
How people prove who they are, how a login finds its tenant, and which provider carries the codes are expensive to change once people use them.
The product owner decided (backlog E1): MSG91 as the SMS provider, with DLT registration; no single sign-on; password login only as a fallback for tenant admins.

## Decision

- **Phone first.** Everyone signs in with a one-time code (OTP) sent by SMS to the phone on their identity.
  The code is six digits, works for five minutes and only once, and creates the same signed session cookie as the password login.
- **Password for tenant admins only.** Email and password stay as a fallback for members with the admin role, for example when SMS is down or an admin has no phone on record.
  A correct password of any other member is refused with "Password sign-in is only for company admins"; a wrong password gets the same generic message as before, so the answer never tells the role.
  Only admins have a password hash; the column is null for everyone else.
- **No single sign-on.** Google and Microsoft sign-in are not wanted and not planned.
- **Phone numbers** are stored in E.164 (`+919845012345`), unique per tenant (ADR 0002), with a check constraint.
  `normalizePhone` in `packages/shared` reads what people type; a number without a country code is read as an Indian mobile number.
- **Finding the tenant.** A code is asked for a phone, not a tenant.
  At verification the phone's active memberships across tenants are looked up (v1: one membership per identity, so one per tenant).
  One match signs in; several matches return the companies (409) once the code is proven right, without using the code up, and the second call with the chosen company uses it.
  The password login works the same way.
- **Challenges.** Each request creates an OTP challenge (`otp_challenges`): phone, client address, an HMAC-SHA256 of the code keyed with the server secret and bound to the challenge id, expiry, wrong attempts and when it was used.
  Only the latest challenge of a phone can be verified, under a row lock, so a code cannot be used twice by two requests at once.
  The table holds no tenant data and has no `tenant_id`: a challenge comes before any tenant is known, and is kept for numbers that belong to nobody too.
  Rows older than a day are deleted on the next request.
- **No account enumeration.** A number without an active member gets the same answer as one with: the same status, the same body and the same timing.
  Nothing is sent and no code matches.
  The SMS is sent after the answer, in the background (see below), so neither a slow provider nor a failed send shows in the answer.
- **Limits**, counted in the database so they hold across restarts and API instances; steps for one phone, one email and one address are serialised with transaction advisory locks (phone or email first, then address), so concurrent requests cannot pass a limit together:
  - five wrong codes lock the challenge, even against the right code, until a new code is asked for;
  - ten wrong codes for one phone within 24 hours, across all its challenges, lock the phone: no code is sent and no code is accepted, the right one included, until the oldest of those ten is 24 hours old.
    A sign-in does not clear them, so signing in once cannot reopen guessing; the "tries left" on screen is the smaller of what the challenge and the phone have left.
    At ten guesses a day, guessing a six-digit code takes on average over a hundred years;
  - 30 seconds before another code for the same phone, unless the last one was used to sign in;
  - five codes per phone per hour, counted since the phone's last sign-in, so signing in on a second device is not held back;
  - 30 codes per client address per hour that were not used to sign in;
  - the admin password login: ten wrong passwords for one email (lower case) within an hour lock that email, and 30 wrong passwords from one client address within an hour lock that address, the right password included, until enough of them are an hour old.
    The answer to a wrong password stays "Email or password is incorrect"; a locked email or address answers 429 with the wait, for emails with and without an account alike, and a missing account costs the same bcrypt comparison as a wrong password.
  Wrong codes and wrong passwords are kept as login failures (`login_failures`: method, phone or email, client address, time), a day long; like challenges they come before any tenant is known and have no `tenant_id`.
  Behind a load balancer `TRUST_PROXY` must be set to the number of proxies, so the client address is the person's and not the proxy's.
  Only a whole number is accepted: `true` or a list would trust addresses the client writes into `X-Forwarded-For` itself and let it pick a new address per request; anything else stops the API at start.
- **SMS adapter.** `SmsSender` sends a code to a phone and holds no rules.
  The provider is an explicit choice, `SMS_PROVIDER`:
  - `msg91`: MSG91, which needs `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` and `MSG91_SENDER_ID`.
    It posts to the v5 Flow API (`https://control.msg91.com/api/v5/flow`) with the `authkey` header, the template id, the sender id and the number without the plus.
    The MSG91 template carries the DLT-registered text and its DLT template id; the code fills the variable named by `MSG91_OTP_VARIABLE` (default `otp`, so the text holds `##otp##`).
  - `development`: sends nothing, logs the code and returns it to the login screen (`devCode`) for every number with an account, so anyone can sign in as anyone.
    For local development and tests only; refused when `NODE_ENV=production`.
  - `none` or unset: phone login answers 503 "not set up" for every number, and codes are never shown.
  The API refuses to start on an unknown provider, `msg91` without its variables, some but not all MSG91 variables, MSG91 variables without `SMS_PROVIDER`, or `development` in production.
  Nothing falls back to the development provider: a deployment that forgets the setting gets no phone login, never an open one.
- **Background sending.** The code is sent after the answer, by a pg-boss job on the `otp-sms` queue (`OtpDelivery`, ADR 0020), so a send survives a restart of the API and failed sends are kept in one place, `pgboss.job`.
  The job carries the challenge id and the code sealed with AES-256-GCM under `JOBS_ENCRYPTION_KEY`, bound to the challenge id; neither the plain code nor the phone is stored in the jobs tables, and the phone is read from the challenge when the job runs.
  Every attempt first checks that the challenge is still the phone's latest, unused and unexpired, and stops without sending otherwise, so retries end once the code is used, has expired or was replaced.
  A failed send is logged (the number masked, never the code) and retried three times, waiting 5 to 10, 10 to 20 and 20 to 40 seconds, all inside the five minutes a code works; a send active for a minute is taken as cut off and retried.
  A number without an account queues a job too, which finds nothing to send, so every answer that does not show the code does the same work.
  If every attempt fails the person gets no SMS and asks again after the 30-second wait, as they would for a lost SMS; the 503 that used to tell them at once is gone, because it also told everyone which numbers have an account.
  Finished jobs, which hold only a sealed code that no longer works, are deleted after a day.
- **Session secret.** `SESSION_SECRET` (at least 32 characters) signs sessions and keys the code hashes; the API refuses to start without it.
  A fixed development secret stands in only with `SMS_PROVIDER=development` outside production, where every code is shown on screen anyway.
- **Demo tenants never get a real SMS.** Their phone numbers are placeholders that may belong to strangers.
  With `DEMO_LOGIN_CODES=true`, a phone that belongs to demo tenants only gets its code on screen instead of by SMS, whatever the provider, even `none`.
  The flag is off by default: then such a phone is treated like a number without an account (nothing sent, nothing shown, no code matches), except with the development provider, which shows every code.
  `npm run dev`, the API tests and the end-to-end tests turn it on; a hosted demo turns it on explicitly.
  Demo tenants are open to anyone shown the demo, so showing their codes there gives nothing away.
- **Configuration**, all read once at start:
  - `SMS_PROVIDER` (`msg91`, `development`, `none`; default `none`), `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `MSG91_SENDER_ID`, `MSG91_OTP_VARIABLE`;
  - `DEMO_LOGIN_CODES` (`true` or `false`; default `false`);
  - `SESSION_SECRET` (required outside explicit development mode);
  - `TRUST_PROXY` (a whole number of proxies; default none);
  - `JOBS_ENCRYPTION_KEY` (required; seals codes in job payloads, ADR 0020).
  The API dev script sets `PMIS_LOCAL_DEV=true`, which defaults `SMS_PROVIDER=development`, `DEMO_LOGIN_CODES=true` and a development `JOBS_ENCRYPTION_KEY` after the repo-root `.env` is read, so `.env` can still choose otherwise; nothing else sets it.

## Consequences

- The login screen shows the phone and code flow by default and the admin password form behind a button; demos and local development read the code from the screen.
- Tests sign in demo users the way people do: API tests and end-to-end tests opt in to the development provider and demo codes and read `devCode`; admins without a phone use the password.
- Lockouts can be used against a person: anyone who knows a phone number or an admin email can lock it with wrong guesses (a phone for up to a day, an email for up to an hour).
  We accept that over guessable sign-ins; an admin locked out of the password can still use their phone, and the windows end on their own.
- A failed SMS no longer shows on the screen; operators see it in the API log.
- MSG91 needs an approved DLT entity, sender id and OTP template before production; until then production cannot send codes, and admins sign in with their password.
  They were approved on 2026-12-17 (sender id `COGNCT`), and the hosted environment sends codes through MSG91 since then.
- Moving to another provider (Twilio, a WhatsApp channel) is a new `SmsSender`; codes, limits and sessions do not change.
- There is still no screen to add people or change a phone; phones and admin passwords come from the seed or the database (shortcut 68).
- Allowing several memberships per identity later changes only how the tenant is chosen after a code is proven.
