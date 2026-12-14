# 3D space Phase A - finishing agents

These three agents run after W6, W5b, Q1 and C1 have merged into `space-phase-a`, one after another, each in its own worktree.
Each one reads `CLAUDE.md`, `docs/plans/3d-space-phase-a.md` (all "Decisions taken during the build" notes) and this file first.

## Shared rules

- Setup: `git merge --ff-only space-phase-a`, then `npm install`.
- Own test resources: `TEST_DATABASE_NAME=pmis_test_<agent>`; e2e stack with own `E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_DATABASE=pmis_<agent>_e2e`, `E2E_BUCKET=pmis-<agent>-e2e`. Never touch port 3121.
- Work the Matt Pocock `/implement` way: use the `mattpocock-skills:tdd` skill only at pure seams you add (agreed: pure helpers; behaviour through the existing e2e); typecheck and single tests often; `npm run check` once at the end; `mattpocock-skills:code-review` on the work since the branch point; commit to the worktree branch with plain messages and no Co-Authored-By trailer.
- No em dash characters anywhere. Every domain word through labels.
- Report: branch, final commit, what changed, results, anything left.

## C2 - web cleanup (step 4)

Owns all of `apps/web/**`, `packages/shared/**`, `e2e/**` except screenshot baselines, plus root config files for prettier.

1. Formatting: the repo has no Prettier config and does not use Prettier (ESLint is the standard), so do not introduce it; skip this item.
2. Register label keys used through the fallback or hardcoded: carriageway, median, shoulder, footprint, alignment, not started, done, on plan, behind plan, section at; use them in `progress-colors.ts`, `RoadCorridor.tsx`, `SectionSlicer.tsx`, setup and ui files. Add them to the glossary in `docs/domain-model.md` if they are domain words.
3. Move the level height defaults (3.6 / 3.0 / 3.3) into `packages/shared` and use them in `apps/api/src/db/seed/building.ts` and `apps/web/src/features/space/setup/answers.ts`.
4. Ground-level default: exact match of the pack word first, then a contains match.
5. Reuse `StatTile`, `Field`, `ErrorNote` instead of local copies in `setup/parts.tsx` where the look allows; offer "Back to the outline" from an error code instead of matching message text (add the code in the API error if needed).
6. Sidebar: bottom nav items are clipped behind the footer fade at 1440x900 (existing bug); fix so every item is reachable and nothing looks cut.

## V1 - visual review and polish (step 5)

Owns `apps/web/**` and the Playwright screenshot baselines (update them only for intended visual changes, and say which).

Walk every state on the seeded projects at 1440x900 and 1024x768 with a temporary Playwright script, read every screenshot, and fix what looks off, obsessively:
- building: 3D iso, presets, hover, selection, isolate, explode, every mode, time slider scrub and play, table, immersive, panel tabs and every panel state, wizard steps, empty and error states;
- road: overview readability (sandwich visible from the first frame), peel, layer chips, section cut, hover, fly-along, terrain on and off, satellite;
- entry points: overview card, StackView tower link, road map link.
Known notes to verify: below-ground levels read as below grade; one breadcrumb only; no redundant code badge; labels never overlap; controls share one visual language; nothing overlaps at tablet width.
Deliver before and after screenshots and a short list of what changed.

## F3 - final verification (step 6)

Owns any file needed to make the gates green, with the smallest fix and a note per fix.

1. Fresh clone state: `npm install`, `npm run db:migrate` on a fresh test DB, `npm run check`, `npm run e2e` (full, own stack). Both must be green twice in a row (catch flakiness); any flaky test gets its root cause fixed.
2. Verify the acceptance checks in `docs/plans/3d-space-phase-a.md` "Verification" one by one and report each as pass or fail with evidence.
3. Check docs match the code: `docs/domain-model.md` 18.2 and glossary, ADR 0027, shortcuts 103-111 and backlog phase H, `docs/demo-script.md` (Q2's 3D walkthrough).
4. Report a release note for the product owner: what Phase A delivers, known shortcuts, how to demo it.

## Added during the build

- C2 also: accessible names on `NodePanel` figure tiles (dl/dt/dd or aria-label); `data-node-id` on each scene label wrapper; `data-testid="fly-chainage"` on the fly-along readout. Q1 then switches its selectors to them.
- F3 also: the shared Postgres went into recovery under memory pressure while 4 agents ran e2e and API suites; run the final gates with no other agents running.
- V1 also: the section cut opens at the middle of the road; open it at the selected segment, or else at the first stretch behind plan, so the demo does not need a long ruler drag. Then update `docs/demo-script.md` 6a.
- F3 also: re-check every control name and shortcut in `docs/demo-script.md` 6a against the final UI (Q2 wrote it against W6's work in progress), and the seeded correction chainage.
- C1 merged (API cleanup; 819 tests green). Follow-ups for F3 or a later pass: the portfolio builds one cash-flow report per project (batch it, or have test files archive the projects they create); tune the docker-compose Postgres for tests (shared buffers, checkpoints) since it went into recovery twice under parallel load; Mailpit refused SMTP once during a run.
- W6 merged (check green: 14 / 248 / 819). V1 also fixes these W6 known gaps in W5's files: `CameraRig` frames the selection to the whole canvas so a selected tower sits under the side panel (add a right inset or `setViewOffset` for the panel width); `CameraRig` fixed `LABEL_ROOM_PX` (420) makes the wizard preview model tiny (allow zero room in the preview); the fly-along HUD sits top-centre under the mode switch (move it bottom-centre and stop hiding the left chrome); the section card (`bottom-20 left-5`) may touch the slider on short screens.
- C2 also: `parseSpaceSearch` keeps only `thread` among unknown params; check no other app-wide search param (for example `?help=`) is needed on the space route.
- C2 merged (check green: 14 / 251 / 819). V1 also: hardcoded words left in `SpacePage.tsx` ("Over N pts behind plan"), `NodePanel` ("needs a plan") and the footprint error messages in `setup/answers.ts`; the only C2 visual change is the sidebar footer (Log out beside the name, white fade).
- F3 also: `boq-tree.test.ts` 10,000-row budget still timed out once under load after C1's fix, and `schedule-converter-import.test.ts:185` got "uploaded" where "failed" was expected (timing race); find and fix both root causes.
- Q1 merged (space spec 17/17, 12 macOS baselines, check green). Screenshot tests deliberately serve `/space`, `/space/timeline` and `/space/nodes` from the web fixtures (fixed dates) so baselines do not drift; the flows use the seeded data.
- V1 also: `CameraRig` frames a new selection from wherever the camera points at that moment, so `?node=<id>&explode=1` opened during the preset flight ends on different poses (frame from the preset direction or after the camera rests); tablet breadcrumb truncates badly; section card touches the slider on tablet. Update the baselines after these fixes.
- F3 also: the shared Docker Postgres crashed twice during full e2e runs (a backend exited with code 2, then all connections dropped): find the cause (check the container log; for example `/dev/shm` size, memory) and fix it in `docker-compose.yml`; `schedule-import` e2e timed out once waiting for the sidebar Schedule link; move the phone sign-in helper into `e2e/helpers.ts`; a single clean full `npm run e2e` is still outstanding.
- V1 merged (check green 14 / 261 / 819; space spec 17/17 twice; all 12 baselines updated on purpose). Open after V1, for a later polish pass, not F3: the U-turn near 2+000 is busy when peeled; exploded floors cast faint striped shadows; in the exploded building view some level labels are hidden by the overlap rule (Tower 1 shows 9 of 12); the road opening view still leaves much empty terrain; a click-select in the canvas now waits 260 ms so double-click can isolate.
- F3 merged: gate green twice (check 14 / 261 / 819; full e2e 104 passed, 0 skipped). Postgres crash fixed with `init: true` (orphaned health probes, docker-library/postgres#1349); `db:migrate` builds shared first; e2e folder typechecked; shared `signInByPhone`.
- Open after Phase A (for the product owner to prioritise): road legend in Progress mode shows the purple scale while layers draw in material colours; amber behind-plan outlines make the building busy; the panel's planned figure stays at today while the slider is in the past; THREE.Clock deprecation warning; plus the V1 open items. Docs gaps: frame list when the plan starts in the future, ADR missing origin fallback and endpoint permissions, "tree order" wording, "Ahead of plan" glossary entry, seed ground-level rule.
