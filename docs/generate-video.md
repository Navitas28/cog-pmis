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
   Viewport 1366x768, `deviceScaleFactor` 1.5, `reducedMotion` off, output 1920x1080 only (YouTube makes the smaller sizes).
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
6. **Recording data:** the e2e stack on its own ports, database and bucket (`pmis_videos_e2e`, `pmis-files-videos-e2e`, `apps/api/test/e2e-stack.ts`).
   The seeded demo company is never on camera: its name may belong to a real firm and it shows demo-only tools.
   Instead each render makes an invented sample company off camera (`tools/help-videos/sample-company.ts`) with the code of `npm run tenant:create` and `npm run user:create`: "Tarangini Buildtech Pvt Ltd", neither a demo nor a test company, so no demo tools and no tester `?` buttons appear.
   Its people have `example.com` emails; they sign in through the API off camera, and the signed-in person's name shows as "You".
   Each video sets up its start state through the API before recording (3.3: a fresh empty building project "Neelvana Residency" for the customer "Neelvana Developers Pvt Ltd"), and fixes the clock with `page.clock.setFixedTime`.
   The seed and the end-to-end tests are unchanged.
   Recording runs against a production web build (`vite build` + `vite preview`), because the dev server shows the "Demo users:" row (`LoginPage.tsx:246`).
7. **Hosting on YouTube (decided 16 December 2026, replaces S3):** videos are public, on the existing Cognecto YouTube channel, so there is no bucket storage and no own player.
   `npm run videos:publish -- <id>` uploads through the YouTube Data API v3 (`videos.insert`) with title, description (chapters block from 00:00), tags, the VTT captions (`captions.insert`), the thumbnail (`thumbnails.set`) and the playlist (`playlistItems.insert`).
   Auth: OAuth 2.0 for the channel's Google account, consented once on a laptop; the refresh token is a GitHub secret (`YOUTUBE_REFRESH_TOKEN`, with `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`). Service accounts cannot upload to YouTube.
   Until the Google Cloud project passes the YouTube API audit, API uploads are locked to private; every video is uploaded private and the product owner makes them public on launch day, all 48 together.
   Default quota is 10,000 units a day and an upload costs about 1,600, so about 6 uploads a day: the publish job queues and resumes across days until the audit raises the quota.
   YouTube cannot replace the file of an existing video, so a re-render becomes a new video id: re-render only on real changes, and the publish job updates the manifest and playlist and unlists the old video.
   A committed manifest `docs/guides/videos.json` (id, title, playlist, required permission, route list, content hash, YouTube id, duration, chapters) is the source of truth; it ships in the image with the guides.
   Rendering and publishing are separate commands, so a render never uploads by accident.
8. **Visibility in the app:** new `HelpVideosController` at `/api/v1/help-videos`, not inside `HelpController` (its class-level `@TestCompanyOnly()` would 404 customers).
   `@SignedIn()`; each video declares the permission its task needs (step 05: `boq` `create`), and the list returns only videos the caller `can()` do (`packages/shared/src/access.ts:63`).
   The videos are public on YouTube anyway; the filter only keeps each user's list relevant to their role.
9. **Web:** a "Help videos" nav item for every user, a list page grouped by playlist, and a player page embedding the YouTube player (`youtube-nocookie.com`, captions on by default, chapters from the manifest as a clickable list that seeks the player), plus a play button in the page header on routes that have a video (same pattern as `GuideButton.tsx`).
   All labels through the label helper.
10. **Fonts:** Inter is declared (`apps/web/src/styles.css:4`) but never loaded, so rendering differs per machine.
    Self-host Inter (`@fontsource/inter` or a woff2 in the web build) and wait for `document.fonts.ready` before recording. Fixes the product too.

## Work, in order

1. **Spike** (gate): Argo against step 05. Decide adopt or build. Record the result in the ADR.
2. **Pipeline** in `tools/help-videos/` (or Argo config): recorder, step and mark log, voice engines (Google, Sarvam), lexicon, ffmpeg mux, VTT and chapters, poster, manifest writer.
   Commands: `npm run videos:render -- 3.3` (or the walkthrough step, `-- 05`; local output in gitignored `out/videos/3.3-import-boq/`: `video.mp4`, `captions.vtt`, `chapters.json`, `thumbnail.png`, `youtube.json`, `marks.json`), `npm run videos:publish -- 3.3` (not built yet).
   The branding around the recording (sting, title card, lower thirds, end card, thumbnail, chime) is drawn by `tools/help-videos/brand.ts` from `tools/help-videos/brand/cards.html` and `brand.json`, as docs/video-branding.md describes.
3. **Inter font** loaded in the web app.
4. **Pilot video script** `e2e/videos/3.3-import-boq.video.ts` (video 3.3, from step 05), reusing `e2e/helpers.ts` (`signInByPhone`, `importBoq` selectors) and the selectors of `e2e/project-setup.spec.ts:8-72`.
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

- `npm run videos:render -- 3.3` produces the MP4 and checks it: h264, yuv420p, 1920x1080, 30 fps, AAC, moov at start, chapters by YouTube's rules, -16 LUFS integrated and a true peak at most -1.5 dBTP, caption lines at most 42 characters, no gap between lines over 1.5 s.
- VTT validates and each cue starts within 100 ms of its action on screen (checked by watching and from the mark log).
- Watch the pilot end to end: crisp text, cursor and click highlights visible, no dev-only UI, Inter font, no dead air over 1.5 s.
- API tests (`apps/api/test/help-videos.test.ts`): list filtered by permission (site engineer does not get step 05, project manager does), customer company gets 200 (not 404), unknown id 404, tenant isolation unaffected.
- Web unit test: every manifest route exists in `apps/web/src/router.tsx` (like `guide-routes.test.ts`).
- E2E: player page loads the video, `readyState` reaches 2, seeking to a chapter works (Range from the bucket), captions track present.
- `npm run check` and `npm run e2e` pass.

## Rendering at scale

- Final renders run on GitHub Actions (free for this public repository), one video per runner in parallel, on the same local Docker stack as `npm run e2e`; the laptop only renders 720p drafts with `--preview`.
- The workflow runs only on manual dispatch or on `main`, never on pull requests from forks, because it holds the Google and YouTube secrets.
- Raw frames are deleted right after encoding; finished files live only as workflow artifacts until published.
- On pull requests the video scripts run without recording, as fast tests.

## Needed from the product owner

- `GOOGLE_TTS_API_KEY` in repo-root `.env`: Google Cloud project with Text-to-Speech API enabled, billing on, key restricted to `texttospeech.googleapis.com`.
- Approval of the pilot video before rollout, then of the video catalogue (`docs/video-series.md`).
- YouTube: enable the YouTube Data API v3 in the same Google Cloud project, create an OAuth client (Desktop app), sign in once with the Cognecto channel's account, and apply for the YouTube API audit.
