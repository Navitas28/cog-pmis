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
- **No account enumeration.** A number without an active member gets the same answer as one with; nothing is sent and no code matches.
- **Limits**, counted in the database so they hold across restarts and API instances; requests for one phone and from one address are serialised with transaction advisory locks (phone first, then address), so concurrent requests cannot pass a limit together:
  - five wrong codes lock the challenge, even against the right code, until a new code is asked for;
  - 30 seconds before another code for the same phone, unless the last one was used to sign in;
  - five codes per phone per hour, counted since the phone's last sign-in, so signing in on a second device is not held back;
  - 30 codes per client address per hour that were not used to sign in.
  Behind a load balancer `TRUST_PROXY` must be set (the number of proxies), so the client address is the person's and not the proxy's.
- **SMS adapter.** `SmsSender` sends a code to a phone and holds no rules.
  - MSG91 when `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` and `MSG91_SENDER_ID` are all set (some but not all stops the API at start).
    It posts to the v5 Flow API (`https://control.msg91.com/api/v5/flow`) with the `authkey` header, the template id, the sender id and the number without the plus.
    The MSG91 template carries the DLT-registered text and its DLT template id; the code fills the variable named by `MSG91_OTP_VARIABLE` (default `otp`, so the text holds `##otp##`).
    A failed send drops the challenge and answers 503, so the person can try again at once.
  - Otherwise the development adapter: it logs the code and the API returns it to the login screen (`devCode`), because nothing is sent.
  - In production without MSG91, phone login answers 503 "not set up" and codes are never shown.
- **Demo tenants never get a real SMS.** Their phone numbers are placeholders that may belong to strangers, so when a phone belongs to demo tenants only, the code is returned to the screen instead of sent, in every environment.
  Demo tenants are already open to anyone shown the demo.

## Consequences

- The login screen shows the phone and code flow by default and the admin password form behind a button; demos and local development read the code from the screen.
- Tests sign in demo users the way people do: API tests and end-to-end tests read `devCode`; admins without a phone use the password.
- MSG91 needs an approved DLT entity, sender id and OTP template before production; until then production cannot send codes, and admins sign in with their password.
- Moving to another provider (Twilio, a WhatsApp channel) is a new `SmsSender`; codes, limits and sessions do not change.
- There is still no screen to add people or change a phone; phones and admin passwords come from the seed or the database (shortcut 68).
- Allowing several memberships per identity later changes only how the tenant is chosen after a code is proven.
