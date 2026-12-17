# ADR 0031 - Customer help videos, generated from code and hosted on YouTube

Date: 2026-12-16. Status: accepted.

## Context

The help module (ADR 0028, 0029) gives testers step-by-step guides, but only inside test companies.
Customers need to learn every module too, and the product owner wants short narrated videos for that, from the first step of a task to the last.
Videos recorded by hand go stale with every change to the screens, and re-recording 48 of them by hand would not happen.
The plan, the research behind it and the open points are in `docs/generate-video.md`; the series of 48 videos is `docs/video-series.md`, and the look is `docs/video-branding.md`.

## Decision

- **Generated from code.**
  Each video is a Playwright script (`e2e/videos/<id>-<slug>.video.ts`) that performs the task on the end-to-end stack while the recorder (`tools/help-videos/recorder.ts`) takes screencast frames.
  Every narration line is synthesised and measured before recording, and the steps are placed on one timeline from a mark log, so the voice, the captions and the chapters cannot drift from the picture.
  `npm run videos:render -- 3.3` records, adds the branding (sting, title card, lower thirds, end card, thumbnail) and checks the result: codec, size, loudness, chapters by YouTube's rules, caption line length, no long silence.
  A change to the screens is fixed by changing the script and rendering again.
- **Narration is separate from the guides.**
  The guides stay worded for testers; each video script holds its own customer-worded lines next to the actions they narrate.
  A narration lexicon (`tools/help-videos/lexicon.ts`) changes only what the voice reads ("B O Q"), never the captions.
- **An invented company in every video.**
  Each render makes a fictional sample company off camera, with the same code as `npm run tenant:create` and `npm run user:create`, and sets up the start state of the video through the API.
  No seed data, real customer, real file or demo tool is ever on screen, and every description says the names and figures are fictional.
- **Hosted on YouTube, on the existing Cognecto channel** (`@cognecto-ai`), not in our bucket and not with our own player.
  The channel trailer and home page stay as they are.
  A committed manifest, `docs/guides/videos.json`, is the source of truth for each video: what it is about, what its last render produced (duration, chapters, hashes) and what is on YouTube (video id, playlist, publishing step).
- **Uploads are always private.**
  `npm run videos:publish` uploads through the YouTube Data API v3 with the channel owner's refresh token, and never sets any other visibility.
  The product owner reviews each video on YouTube and makes it public by hand in YouTube Studio.
  No API compliance audit is asked for, so the default quota of 10,000 units a day stands: about 2,150 units a video (upload 1,600, captions 400, thumbnail, playlist and description updates), so about 4 videos a day.
- **Rendering and uploading are separate, and both run on GitHub Actions.**
  `help-videos-render.yml` renders on manual dispatch, one video a runner, and keeps the results as assets of a draft GitHub release ("help-videos-<date>"), which is not public; the drafts are deleted after launch.
  `help-videos-upload.yml` runs daily just after the quota resets at midnight Pacific time, uploads the next 4 pending videos, and records the new YouTube state on the branch `help-videos-manifest` with a pull request to main.
  A run stopped by the quota exits with code 75, which the workflow takes as done for today.
  Neither workflow runs on pull requests, because they hold the voice key and the YouTube token and the repository is public.
- **Publishing is resumable and never uploads the same file twice.**
  Each step (uploaded, captions, thumbnail, in-playlist) is written to the manifest as soon as it is done, with the hash of the uploaded file.
  YouTube cannot replace a video's file, so a new render is uploaded as a new video; the old one leaves the playlist and, if it was public, becomes unlisted so links to it still play.
- **Next steps are clickable twice over.**
  Each description links the next, previous and first-to-watch videos and the playlist once they are on YouTube, and the publisher updates earlier descriptions (`videos.update`) as later videos arrive.
  End screens cannot be set through the API, so the publisher writes a checklist, `out/videos/end-screens.md` (`npm run videos:end-screens`), with each video's Studio link and what goes in each slot.

## Alternatives rejected

- **Recording by hand.** Stale with the first screen change, and no way to keep 48 videos in step with the product.
- **Our own bucket and player.** Storage, streaming, captions and a player to build and run, and no search or channel reach; YouTube gives all of that.
- **Videos in the tester guides' words.** Guides are written for testers who check behaviour; customers need the reason for each step and fewer internal terms.
- **The seeded demo company on camera.** Its names may belong to real firms, and it shows demo-only tools.
- **Asking for the YouTube API audit for a larger quota.** It takes weeks and needs a public-facing app review; 4 videos a day uploads the whole series in under two weeks.
- **Workflow artifacts between render and upload.** They expire and cannot be fetched by a later scheduled run without extra tokens; a draft release keeps them until deleted and is readable with the workflow's own token.

## Risks

- YouTube's policy for API projects that have not been audited says their uploads are restricted to private viewing.
  The product owner checks with the first upload (3.3) whether YouTube Studio lets the visibility be changed; if it is locked, publishing needs the audit after all, or uploads by hand in Studio.
- A Google Cloud OAuth consent screen left in "Testing" issues refresh tokens that expire after 7 days; it must be "In production" for the daily upload to keep working.

## Consequences

- A video is as current as its last render; a release that changes a screen in a video needs a re-render and a new upload, and the old video id stays on the channel.
- The synthetic voice is not byte-for-byte repeatable, so every render is a new file: render only for real changes.
- End screens, info cards and the pinned comment are manual work in YouTube Studio for each video.
- Accepted for now, recorded as shortcuts 123 to 128: the default quota without audit, a units log per machine, no resume of a broken upload on a new runner, end screens and cards by hand, no role path playlists, and the tools' tests on the shared package's Vitest.
