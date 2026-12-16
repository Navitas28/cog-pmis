# Plan: narrated help videos for customers, generated from code

## Context

The help module (ADR 0028, 0029) gives testers step-by-step Markdown guides, but only inside test companies.
The product owner wants real customer users to learn every module through short narrated videos, step 1 to last step.
Hand-recorded videos go stale with every UI change, so videos are generated from code: a Playwright script performs the steps on seeded data, a voice reads customer-worded narration, ffmpeg produces MP4 + captions + chapters, and the app plays them to every user whose role can do the task.
English only. Pilot: walkthrough step 05, BOQ Excel import. The product owner reviews the pilot before the other videos are written.

Research done (three agents): codebase map, recording and sync best practice, voice APIs. Key findings are baked into the decisions below.

## Decisions

1. **Recording:** Playwright `page.screencast` (installed 1.66.0) with `onFrame` JPEGs at quality 90, written to disk with timestamps, encoded afterwards with libx264 at constant 30 fps (`-crf 18 -preset slow -pix_fmt yuv420p -movflags +faststart`).
   Not `recordVideo`: hardcoded low bitrate, frame freezes, no codec control (Playwright issues #17217, #31424).
   Viewport 1366x768, `deviceScaleFactor` 1.5, `reducedMotion` off, output 1920x1080 plus a 1280x720 copy.
2. **Sync, timeline first:** synthesize every narration line before recording and measure it with ffprobe.
   Each step: log a mark, act, wait on real UI state (locators, never sleeps), then hold until the line has finished plus 400 ms.
   Audio clips are placed at the logged marks (`adelay` + `amix normalize=0` + `loudnorm I=-16 TP=-1.5`), so audio cannot drift from video.
   VTT captions and chapters come from the same mark log.
3. **Voice:** Google Cloud TTS Chirp 3 HD, one pinned `en-IN-Chirp3-HD-*` voice, `speakingRate` about 0.92 (130 to 140 words a minute for non-native listeners).
   Cost: 1M characters free a month, a full set is about 80k, so effectively free.
   Behind a `VoiceEngine` interface; Sarvam Bulbul V4 Flash is the fallback adapter.
   Clips cached on disk by hash of (text, voice, rate, lexicon); output is not byte-deterministic, so a cached clip is the canonical take.
   Pronunciation by text normalisation in a narration lexicon ("BOQ" read as "B O Q", "₹3.84 Cr" as "3.84 crore rupees"), not by custom pronunciations (en-IN support unconfirmed).
   Auth: restricted API key `GOOGLE_TTS_API_KEY` in repo-root `.env` (verify one call); fall back to `gcloud auth application-default login` if keys are refused.
4. **Build or adopt:** half-day spike with Argo (`@argo-video/cli`, MIT, Playwright screencast + TTS cache + marks + VTT/chapters).
   Adopt it only if it renders step 05 at the quality above, accepts a custom Chirp 3 HD engine, and its version can be pinned.
   Otherwise build our own small recorder (about 4 files) on the same design. Brag (latent-spaces/brag) rejected: AI-written one-off marketing clips.
5. **Narration is separate from guides.** Guides stay tester-worded.
   Each video script holds its own customer-worded lines next to the actions they narrate:
   `step("Click Check rows. Every row is checked before anything is saved.", async () => ...)`.
6. **Recording data:** the e2e stack (`pmis_e2e`, bucket `pmis-files-e2e`, `apps/api/test/e2e-stack.ts`) with seed tenant "Navkar Infra Builders" (not a test company, so no tester `?` buttons appear).
   Each video sets up its start state through the API before recording (step 05: a fresh empty building project for customer "Skyline Developers Pvt Ltd"), signs in off camera, and fixes the clock with `page.clock.setFixedTime`.
   Recording runs against a production web build (`vite build` + `vite preview`), because the dev server shows the "Demo users:" row (`LoginPage.tsx:246`).
7. **Storage and serving:** MP4, 720p MP4, VTT, chapters and poster go to the bucket under a new global prefix `help-videos/{videoId}/{contentHash}/...` (first non-tenant key: videos are product assets, not tenant data; the ADR records this exception).
   Keys are content-hashed and immutable, so the bucket shared by local and hosted development is safe.
   A committed manifest `docs/guides/videos.json` (id, title, module, required permission, route list, hash, duration, chapters) is the source of truth; it ships in the image with the guides.
   Rendering and publishing are separate commands, so a render never uploads by accident.
8. **Visibility:** new `HelpVideosController` at `/api/v1/help-videos`, not inside `HelpController` (its class-level `@TestCompanyOnly()` would 404 customers).
   `@SignedIn()`; each video declares the permission its task needs (step 05: `boq` `create`), and the list returns only videos the caller `can()` do (`packages/shared/src/access.ts:63`).
   Playback: `GET /help-videos/:id/:asset` answers 302 to a signed URL, like `media.controller.ts:39-47`, so S3 handles Range and seeking.
9. **Web:** a "Help videos" nav item for every user, a list page grouped by module, a player page (`<video>` with the VTT track on by default, a custom chapter list because browsers ignore chapter tracks), and a play button in the page header on routes that have a video (same pattern as `GuideButton.tsx`).
   All labels through the label helper.
10. **Fonts:** Inter is declared (`apps/web/src/styles.css:4`) but never loaded, so rendering differs per machine.
    Self-host Inter (`@fontsource/inter` or a woff2 in the web build) and wait for `document.fonts.ready` before recording. Fixes the product too.

## Work, in order

1. **Spike** (gate): Argo against step 05. Decide adopt or build. Record the result in the ADR.
2. **Pipeline** in `tools/help-videos/` (or Argo config): recorder, step and mark log, voice engines (Google, Sarvam), lexicon, ffmpeg mux, VTT and chapters, poster, manifest writer.
   Commands: `npm run videos:render -- 05` (local output in gitignored `out/videos/`), `npm run videos:publish -- 05`.
3. **Inter font** loaded in the web app.
4. **Pilot video script** `e2e/videos/05-boq-import.video.ts`, reusing `e2e/helpers.ts` (`signInByPhone`, `importBoq` selectors) and the selectors of `e2e/project-setup.spec.ts:8-72`.
5. **Gate:** product owner watches the pilot and approves look, pacing, voice and wording.
6. **Serving:** `HelpVideosController` + service + manifest loader with zod schema in `packages/shared/src/help-videos.ts`; storage key helper in `apps/api/src/storage/keys.ts`; web pages and header button under `apps/web/src/features/help-videos/`.
7. **Docs:** ADR 0031 "Customer help videos" (generated from code, global bucket prefix, permission-gated visibility, separate narration); glossary entry "help video" in `docs/domain-model.md`; any shortcut taken goes into `docs/shortcuts.md`; CLAUDE.md commands section gets the two video commands.
8. **Catalogue and rollout:** a customer video list derived from the walkthrough, dropping tester-only steps (00 tester setup, 23 converter down, 24 revert gaps) and merging tiny ones; product owner confirms the list; then one script per video, a few per batch.
9. **Keep them fresh:** video scripts also run as a Playwright project with recording off inside `npm run e2e`, so a UI change that breaks a video fails the build.
   Full re-render is a release task.

## Risks and mitigations

- Narration and UI out of step, or dead air while the UI loads: marks-based placement, real-state waits, hold only for the remainder of the line.
- Blurry text: screencast frames + x264, scale factor 1.5; fail fast if the first frame size is wrong.
- Frame drops under CPU load: capture first, encode later; one recording at a time.
- Nondeterministic screens (dates, toasts, ids): fixed clock, fresh project per video, wait for toasts to settle.
- Mispronounced terms: lexicon, pinned voice, product owner listens before publish.
- Stale videos: scripts run in e2e; re-render on release.
- Screencast API churn: pin Playwright, re-verify on upgrade.
- AG Grid virtualised rows: wait on gridcells; MapLibre tiles need `VITE_MAPTILER_KEY` for videos that show maps.

## Verification

- `npm run videos:render -- 05` produces MP4 and 720p MP4; `ffprobe` shows h264, yuv420p, 1920x1080 and 1280x720, 30 fps, AAC, moov at start, chapters present.
- VTT validates and each cue starts within 100 ms of its action on screen (checked by watching and from the mark log).
- Watch the pilot end to end: crisp text, cursor and click highlights visible, no dev-only UI, Inter font, no dead air over 1.5 s.
- API tests (`apps/api/test/help-videos.test.ts`): list filtered by permission (site engineer does not get step 05, project manager does), customer company gets 200 (not 404), asset route 302s to a signed URL, unknown id 404, tenant isolation unaffected.
- Web unit test: every manifest route exists in `apps/web/src/router.tsx` (like `guide-routes.test.ts`).
- E2E: player page loads the video, `readyState` reaches 2, seeking to a chapter works (Range from the bucket), captions track present.
- `npm run check` and `npm run e2e` pass.

## Needed from the product owner

- `GOOGLE_TTS_API_KEY` in repo-root `.env`: Google Cloud project with Text-to-Speech API enabled, billing on, key restricted to `texttospeech.googleapis.com`.
- Approval of the pilot video before rollout, then of the video catalogue.
