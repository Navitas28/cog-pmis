---
id: "09"
title: API key and a camera observation
track: walkthrough
routes:
  - /settings/integrations
  - /projects/$projectId/observations
---

## Goal

Prove that another system can send an AI observation through the public API with an API key, and that it changes progress only when a person accepts it.

## Role

The admin from [step 00](00-tester-setup.md): by default only the admin role manages API keys.
Accepting and rejecting is open to any role with approve and reject on AI observations (admin, project manager and site engineer by default).
Start from the project of [step 08](08-progress.md), with progress recorded at "Floor 1" today.
You need `curl` in a terminal on a machine that reaches the API.

## Actions

1. Click "Company settings" at the bottom of the sidebar, then the "Integrations" tab.
2. Click "Create API key", type a name such as "Camera AI, test" and click "Create key".
3. Click "Copy", keep the key somewhere safe for this test, and click "Done".
4. Find the ids the observation needs:
   - the project id is the part after `/projects/` in the address bar;
   - open `/api/v1/projects/<project id>/allocations` on the same web address you use for the app, in the same browser while signed in, and pick two rows at "Floor 1": each has an `id` (the allocation) and a `locationNodeId`.
5. In a terminal, fill in the variables and send a low-confidence observation of the first allocation:

   ```bash
   API=http://localhost:3101/api/v1   # the API of the stack you test
   KEY=pmis_...                       # the key from action 3
   PROJECT=...                        # project id
   LOCATION=...                       # locationNodeId of the first row
   ALLOCATION=...                     # id of the first row

   curl -i -X POST "$API/observations" \
     -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" \
     --data @- <<EOF
   {
     "idempotencyKey": "tester-obs-1",
     "projectId": "$PROJECT",
     "locationNodeId": "$LOCATION",
     "allocationId": "$ALLOCATION",
     "estimatedPercent": 60,
     "confidence": 0.6,
     "modelName": "photon-test",
     "modelVersion": "1.0",
     "captureDeviceId": "cam-01",
     "capturedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
     "note": "Tester observation"
   }
   EOF
   ```

6. Send exactly the same command again.
7. Send a second observation with `"idempotencyKey": "tester-obs-2"`, the second row's `id` and `locationNodeId`, and `"confidence": 0.9`.
8. In the project, click "AI observations" in the project menu.
9. On the low-confidence observation, click "Accept", then "Accept and record progress".
10. On the other one, click "Reject", type a reason such as "Camera saw the next floor" and click "Reject".
11. Back in Company settings > "Integrations", click "Revoke" on the key, then "Revoke key", and send action 5's command once more with a new idempotency key.

## What you should see

- "Integrations" shows the card "API keys" with "No API keys yet" before the first key.
- The key dialog is titled "API key for Camera AI, test", says "Copy the key now. It is not shown again." and "Send it as Authorization: Bearer <key>."
- The key list shows the name, the key as `pmis_<prefix>_…`, "Created", "Last used" ("Never" until the first call) and "Revoke".
- Action 5 answers `201` with `"duplicate": false` and the stored observation; action 6 answers `200` with `"duplicate": true`.
- "AI observations" shows the tiles "Open" 2, "Low confidence" 1 ("Below 0.75: not shown as AI estimate"), "Locations to check" and "Locations seen by AI".
- The "Review queue" tab "Open (2)" lists both: the first with a "Low confidence" badge, the second "Shown as estimate", each with "Confidence", the model name and version, "cam-01", "Captured" and the time, and "Reported" beside "AI".
- The "Reported vs AI estimate" card lists "Floor 1" with "Reported", "AI estimate" and "Site vs AI" for the high-confidence one.
- The accept dialog says "Progress moves from N% (reported) to 60.0% (AI)." and that a new progress update is added with source "AI accepted".
- After accepting, a toast says "Accepted: ... is now 60.0%"; after rejecting, "Rejected. The reason goes back to Photon."
- The "Reviewed" tab shows "Accepted by" and "Rejected by" with your name and the reason.
- After revoking, the key shows "Revoked" and its date, and the last call answers `401`.

## Checks

- Before accepting, "Progress" shows no change from the observations: nothing moves until someone accepts.
- After accepting, "Progress" > "Latest updates" has a new entry with an "AI accepted" badge, and the earlier site entries are still there.
- "Last used" on the key changed from "Never" after the first call.
- Leaving out `capturedAt` answers `400` with "Invalid input" and an issue on `capturedAt`; nothing is stored.
- Reusing "tester-obs-1" with a different `estimatedPercent` answers `409`: "Idempotency key "tester-obs-1" was already used for a different observation".
- An allocation id of another project answers `400` ("Allocation ... is not in project ...").
- An observation with `capturedAt` of yesterday, on an allocation that got progress today, shows "Out of date" and its "Accept" is disabled.
- "Reject" stays disabled until the reason has at least 3 characters.
- A project manager opening "Integrations" reads "Your role does not manage API keys."

## Why

- AI informs, people decide: an observation never changes reported progress by itself; accepting adds a progress entry with source "AI accepted", which may be a correction downwards ([domain model 22.3](../../domain-model.md#223-rules), [ADR 0006](../../adr/0006-photon-observation-api.md)).
- Below the confidence threshold (0.75 unless changed in settings) an observation waits in the queue and is not an AI estimate.
- The idempotency key lets a camera system resend safely: the same key returns the stored observation, never a second one or an overwrite.
- An observation captured before later site work would undo that work, so it is out of date and can only be rejected.
- Only a fingerprint of the key is stored, so a lost key is revoked and replaced, never shown again ([domain model 21](../../domain-model.md#21-integration-layer)).
- "Simulate Photon" on this page exists only in demo companies; a test company sends observations with a key as above.

## Known gaps

- Shortcut 67: an observation of an activity alone (no `allocationId`) cannot be accepted, only rejected ([shortcuts](../../shortcuts.md)).
- Shortcut 32: a location past the AI variance threshold is only flagged on screen; no task or alert is made ([shortcuts](../../shortcuts.md)).
