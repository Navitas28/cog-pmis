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
- A percent of the whole allocation is simple for building work; for long linear allocations Photon may see only a stretch, so revision 2 adds a percent of the observed range that adds or removes coverage.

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
- Accepting an observation with a chainage range still brings the whole allocation to the AI estimate; coverage over the observed range came with revision 2.
- Feedback (`GET /api/v1/observations/feedback`) carries `activityId` next to `allocationId`.

## Revision 2 - percent of the observed range

Date: 2026-12-12 (backlog D2, part B). Status: accepted.

On a long linear allocation Photon sees one stretch, not the whole allocation, so it cannot give a percent of the allocation.
Accepting a percent of the allocation recorded a quantity without a range, so the map and the quantity disagreed (shortcut 19).

- `percentOfRange` (optional boolean, default false): `estimatedPercent` is of the observed chainage range, not of the work.
  It needs a chainage range and an `allocationId` (whose allocation has a chainage range, as before), and no stage, since stages are of the whole allocation.
- Over a range the percent is 100 (the stretch is done) or 0 (it is not); anything else is a 400.
  Photon cannot say where inside a stretch the done part lies, and a quantity without a place on the map is what shortcut 19 was, so a partly done range is sent as separate stretches that are each done or not done.
- Without the field nothing changes: the percent is of the allocation (or of the activity), and accepting brings the allocation to it.
  The field is appended to the idempotency check, so a resend of an observation stored before this revision still matches it, and a resend that adds `percentOfRange: true` is a 409.
- Accepting a range observation uses the range corrections of ADR 0018 (`ProgressService.applyRangeChange`, limited to the observed allocation, on its layer and side): 100 adds coverage over the range, 0 removes it.
  The entry has source `ai_accepted` and the observation's ID; a removal's note says what the AI saw and names the model ("AI observation accepted: 2+500 to 3+000 not done, seen by photon-road 1.4.0 (confidence 0.93)").
  Its quantity follows the covered length, as for any range entry.
  When the site's coverage already agrees, the observation is accepted and no entry is recorded.
- The site figure next to a range observation in the review queue is the share of the range the site covers, on the allocation's side, so "reported" and "AI" compare the same stretch.
  The review page says what accepting will do, for example "Accepting adds coverage 1+000 to 2+000".
- A range observation is not the AI estimate of its allocation (it says nothing about the rest of it), so it raises no variance on the location table.
- Two range observations of one allocation are the same work only where their ranges overlap: a newer one outdates an older one only then, so stretches of a long allocation can be reviewed one by one.
  Likewise, site work dated after the capture day outdates a range observation only when it has no range or its range overlaps the observed one.
  Any other newer observation of the allocation still outdates an older one.
- Feedback carries `percentOfRange` next to `estimatedPercent`.
- Coverage comes from range entries only (ADR 0018). Where the site reported linear work as a quantity without a range, the stretch shows as not covered, so a "not done" observation over it changes nothing when accepted.
