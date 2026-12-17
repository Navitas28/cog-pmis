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
   Recording runs against a production web build (`vite build` + `vite preview`, set in `playwright.videos.config.ts`), because the dev server shows the "Demo users:" row (`LoginPage.tsx:246`).
   **Rich sample company:** a video that needs a company in full swing (the Portfolio, an Overview, approvals, bills, cash flow) calls `createRichCompany()` instead of `createCompany()`.
   It builds the same Tarangini Buildtech off camera with the demo seed's own builders (`apps/api/src/db/seed`), through `tools/help-videos/rich-company-data.ts`: a site engineer (Sandeep Kulkarni) and a quantity surveyor (Nandini Hegde) besides the director and project manager, the building project "Neelvana Residency" (NR-01, Bengaluru, for Neelvana Developers Pvt Ltd) and the road project "Hemavati Link Road Widening, km 0 to 24" (HLR-01, Mysuru, for Vrishabha Expressways Pvt Ltd), with locations, BOQ, baseline, months of progress, camera AI observations, variations, approvals waiting, measurements, bills, receipts, a closed and an open month, comments and tasks.
   The seed's names in texts are renamed by the pairs in `tools/help-videos/sample-people.ts` (`RENAMES`), and the build fails if a word of the demo company (`FORBIDDEN`) is left in any of the company's rows, so a name added to the seed later cannot reach a video.
   Its history is dated from the day it is built, like the seed's, so these videos fix the page clock with `fixClockToday(page)` (10:30 in India, today) and their narration never reads figures that move with the date.
   The seed and the end-to-end tests are unchanged.
   **Phone width:** a script with `phone: true` (playlist 5, the site engineer's videos, decided by the product owner) records a 390 by 844 screen at 3 device pixels a CSS pixel (1 for a draft), and the encoder frames it in the middle of the video with the chapter list beside it, as docs/video-branding.md, "Phone width recordings", describes; such a video has no lower thirds.
   The app has a phone layout for it: below 768 pixels the sidebar is a menu opened from the page header, page actions take a row of their own, and the site screens (progress, AI observations, the measurement book) fit the width.
   **3D videos (playlist 9):** `tools/help-videos/space.ts` gives Chrome leave to draw WebGL in software where there is no graphics chip (`spaceBrowser()`), builds start state T0 by taking the 3D shapes off the rich sample company's building (`withoutShapes()`), and waits for the camera to rest by the scene's labels (`sceneAtRest()`).
   Never take screenshots during a recording: a canvas screenshot puts frames of another size into the screencast, and ffmpeg then stalls on the joined video.
   **Drafts:** `npm run videos:render -- 1.2 --preview` records at one device pixel per CSS pixel and encodes 1280x720 with a fast preset, for checking a script; it does not write `render.json` or the manifest.
   With `E2E_BASE_URL` set (and `E2E_DATABASE`, `E2E_BUCKET` of that stack) a draft records against a stack that is already running, and the sample company of the previous take is deleted first.
7. **Hosting on YouTube (decided 16 December 2026, replaces S3; ADR 0031):** the videos go on the existing Cognecto channel (`@cognecto-ai`), so there is no bucket storage and no own player.
   The channel trailer and home page are not touched.
   `npm run videos:publish -- <id>` (or `-- --next 4`) uploads through the YouTube Data API v3 with plain `fetch` (`tools/help-videos/publish.ts`, `youtube-api.ts`): a resumable `videos.insert` with title, description, tags, category Education (27), language `en-IN`, not made for kids; the VTT captions as "English" (`captions.insert`); the thumbnail (`thumbnails.set`); and the series playlist, found by its title or made private (`playlistItems.insert` at the video's place in the series).
   Auth: OAuth 2.0 for the channel's Google account, consented once with `npm run videos:youtube-login`; the refresh token is in the repo-root `.env` and a GitHub secret (`YOUTUBE_REFRESH_TOKEN`, with `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`). Service accounts cannot upload to YouTube.
   The OAuth consent screen must be "In production": in "Testing", refresh tokens expire after 7 days.
   **Uploads are always private.** The publisher never sets another visibility; the product owner watches each video on YouTube and makes it public by hand in YouTube Studio.
   No API audit is asked for, so the default quota stands: 10,000 units a day, and a video takes about 2,150 (upload 1,600, captions 400, thumbnail 50, playlist 50, description updates 50 each), so about 4 videos a day.
   YouTube's policy restricts uploads from API projects that have not been audited to private; the first upload (3.3) checks whether Studio still lets the product owner make it public, and if not the audit is needed after all.
   **Resumable and never twice:** each step (uploaded, captions, thumbnail, in-playlist) goes into the manifest as soon as it is done, with the hash of the uploaded file; a rerun carries on, and a broken upload resumes from the bytes YouTube has.
   When YouTube says the quota is used up, or today's units leave too little for the next video, the run stops at once with exit code 75 and never retries.
   YouTube cannot replace the file of an existing video, so a re-render becomes a new video id: re-render only on real changes; the publisher uploads the new file, takes the old video out of the playlist, makes it unlisted if it was public, and fixes the links.
   **Clickable next steps:** each description names the next video with its `youtu.be` link and gives the playlist link ("Next: 3.4 Categories https://youtu.be/...", "Playlist: https://www.youtube.com/playlist?list=..."), and the previous and first-to-watch videos the same way.
   A link is added once its video is on YouTube: after every run the publisher updates the description of each uploaded video whose text has changed (`videos.update`), so uploading 3.4 fills the "Next" link of 3.3.
   End screens cannot be set through the API, so they are set by hand in YouTube Studio from a checklist the publisher writes after each run, `out/videos/end-screens.md` (`npm run videos:end-screens` writes it again from the manifest): per video its Studio link, the specific next video for the left slot, the playlist for the right slot, the Subscribe element, and the tip to use "Import from video" so only the left slot changes.
   Every description ends with "Contact the Cognecto team at info@cognecto.com" and the website www.cognecto.com.
   A committed manifest `docs/guides/videos.json` (id, title, playlist, required permission, route list, content and video hashes, duration, chapters, YouTube id, playlist ids, publishing step) is the source of truth; it ships in the image with the guides.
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
   Commands: `npm run videos:render -- 3.3` (add `--preview` for a quick 720p draft that leaves the manifest alone; or the walkthrough step, `-- 05`; local output in gitignored `out/videos/3.3-import-boq/`: `video.mp4`, `captions.vtt`, `chapters.json`, `thumbnail.png`, `youtube.json`, `marks.json`, `render.json`), `npm run videos:publish -- 3.3` and `npm run videos:end-screens`.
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

## Rendering and uploading at scale

- Final renders run on GitHub Actions (free for this public repository), `.github/workflows/help-videos-render.yml`: started by hand with the video numbers or "all", one video per runner in parallel, on the same local Docker stack as `npm run e2e` (Postgres with PostGIS, the S3 server and Mailpit).
  The import videos also get the schedule converter, whose image one job builds and shares with them; the image is cached between runs until `services/schedule-converter` changes, as Maven Central stalls downloads from the runners now and then.
  The voice's per-minute quota is shared by all the parallel jobs, so a refused line (429) is tried again after a growing wait, for up to four minutes.
- Videos marked `needsGpu` in the manifest show the 3D view and are never rendered by the workflow: its runners have no graphics chip, and WebGL drawn in software is too slow for the recording (the scene stalls the page, and camera moves would judder).
  "all" leaves them out and names them in the run's summary; naming one fails the run.
  Render them on a Mac with `npm run videos:render -- <number>` and publish them from `out/videos` with `npm run videos:publish -- <number>`.
- Rendered videos wait between render and upload as assets of a draft GitHub release named "help-videos-<date>", one `<id>-<slug>.<video hash>.tar` a video; a draft is never public.
  Delete the draft releases by hand after launch.
- `.github/workflows/help-videos-upload.yml` runs every day at 08:15 UTC, just after the quota resets at midnight Pacific time, and on demand: it takes the next 4 pending videos from the newest drafts (`videos:publish -- --next 4 --from-release`), uploads them private, and commits the manifest to the branch `help-videos-manifest` with a pull request to main (opened once, then updated).
  It carries on from that branch, with main merged in, until the pull request is merged, so no day's YouTube state is lost.
  Exit code 75 (quota used up) counts as success; the end screen checklist goes into the run's summary.
- Both workflows run only on manual dispatch or the schedule, never on pull requests, because they hold the Google and YouTube secrets; each job has the least `permissions:` it needs, secrets reach only the steps that use them, and third-party actions are pinned to a full commit SHA.
- Raw frames are deleted right after encoding.
- On pull requests the video scripts run without recording, as fast tests (not built yet).
## Needed from the product owner

- `GOOGLE_TTS_API_KEY` in repo-root `.env` and as a GitHub secret: Google Cloud project with Text-to-Speech API enabled, billing on, key restricted to `texttospeech.googleapis.com`.
- Approval of the pilot video before rollout, then of the video catalogue (`docs/video-series.md`).
- YouTube: the YouTube Data API v3 enabled in the same Google Cloud project, an OAuth client (Desktop app) with its consent screen "In production", one sign-in with the Cognecto channel's account (`npm run videos:youtube-login`), and `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN` as GitHub secrets.
- GitHub: "Allow GitHub Actions to create and approve pull requests" on (Settings, Actions, General), so the upload workflow can open the manifest pull request.
- After each upload: watch the private video, make it public in YouTube Studio when it is right, and set its end screen from `out/videos/end-screens.md` (or the upload run's summary).
