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
- A percent of the whole allocation is simple for building work; for long linear allocations Photon may see only a stretch, so accepting does not mark a chainage range as covered yet (shortcut 19).

## Revision 1 - observed work and frame position

Date: 2026-12-12 (backlog D2, part A). Status: accepted.

The contract grows by optional fields only, so a client built against the first version keeps working unchanged, and a resend of an observation stored before the revision still matches it.

- `activityId` (optional): the activity observed.
  `allocationId` becomes optional; at least one of the two is required, or the call fails with 400.
  - With both, the allocation must be linked to the activity. Estimated percent and stage are of the allocation, as before.
  - With an activity alone, estimated percent is of the activity. A stage is refused (stage lists belong to items). The location must be on the branch of one of the activity's linked allocations, when it has any, and a chainage range must lie within their ranges.
  - The activity must be of the observation's project and tenant, like every other reference.
- `position` (optional): where the frame was taken, `{ lat, lng, accuracyM? }` in WGS84 degrees, with the GPS accuracy in metres when known.
  It is stored as a PostGIS point and returned with the observation, in the review list and in the response to Photon.
  It takes part in the idempotency check: a resend with another position is a 409.
- The observation overlay on the road map and the building site map draws an observation at its position; without one, the road map falls back to its chainage range (ADR 0009).
- An observation of an activity alone is not an AI estimate (that is per allocation) and cannot be accepted, since progress is recorded on allocations; it can be rejected, and the rejection goes back to Photon as feedback (shortcut 67).
  The site's figure next to it is left empty rather than guessed.
- Accepting an observation with a chainage range still brings the whole allocation to the AI estimate; coverage over the observed range comes with backlog D2 part B (shortcut 19).
- Feedback (`GET /api/v1/observations/feedback`) carries `activityId` next to `allocationId`.
