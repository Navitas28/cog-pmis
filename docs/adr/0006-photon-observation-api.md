# ADR 0006 - Photon observation API

Date: 2026-12-11. Status: accepted.

## Context

Photon (and later other vision sources) sends AI observations to the core (domain model 22).
Once Photon builds against the contract it is expensive to change: field meanings, retries and errors are baked into their client.
AI must never change progress by itself (design principle 3), and retries over unreliable site networks are normal.

## Decision

- Photon calls only the public API, `POST /api/v1/observations`, with a tenant API key (`Authorization: Bearer ...`).
  Admins create and revoke keys at `/api/v1/api-keys` or in Company settings, Integrations; only a hash of each key is stored.
- Every observation references one allocation.
  `estimatedPercent` is the share of that allocation Photon sees as done; `stage` is the last stage fully reached, from the allocation's stage list.
  Location, layer and chainage range must agree with the allocation, or the call fails with 400 and nothing is stored.
- Idempotency is per tenant by `idempotencyKey`: 201 when stored, 200 with the stored observation on a resend, 409 when the key comes back with different content.
- Confidence at or above the project threshold makes the observation the AI estimate at once ("shown"); below it, it waits for review.
  Either way, progress changes only when a person accepts, through a progress entry with source `ai_accepted` that brings the allocation to the AI estimate.
- An observation is out of date once the site records work dated after its capture day (in the project's timezone) or a newer observation of the same work arrives.
  An out-of-date observation is no longer the AI estimate and cannot be accepted, so an old frame can never undo later work.
- Reviewed observations (accepted, or rejected with a reason) are available to Photon at `GET /api/v1/observations/feedback?since=...`.

## Consequences

- Retries are safe, and a buggy client that reuses keys is caught instead of silently overwriting.
- Observations of activities (not allocations) need an additive contract change later: an optional `activityId` with `allocationId` becoming optional.
- A percent of the whole allocation is simple for building work; for long linear allocations Photon may see only a stretch, so accepting does not mark a chainage range as covered yet (shortcut 19).
