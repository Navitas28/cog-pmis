# Video branding - intro, cards, thumbnails, sound and channel

How every Cognecto PMIS help video looks and sounds around the screen recording, and how the YouTube channel is organised.
It complements [video-series.md](video-series.md) (what each video says) and [generate-video.md](generate-video.md) (how a recording is made).
Everything here is rendered by code: HTML pages screenshot frame by frame by Playwright, then joined and mixed by ffmpeg.
The installed ffmpeg has no `drawtext` filter (it is built without freetype), so ffmpeg never draws text; it only overlays, cross-fades and concatenates images that already carry the text.
Nothing needs a video editor.

Mockups, open in a browser from this folder:

- [video-branding/intro-frame.svg](video-branding/intro-frame.svg) - the resting frame of the logo sting.
- [video-branding/title-card.svg](video-branding/title-card.svg) - the title card that follows the sting, with the lower third position.
- [video-branding/end-card.svg](video-branding/end-card.svg) - the 20 second end card with the YouTube end screen slots.
- [video-branding/thumbnail.html](video-branding/thumbnail.html) - the thumbnail template, driven by a manifest entry (`?id=3.3`, `?id=5.1`, `?id=0.1`).

The logo files are copies of the product owner's originals, unedited, in [video-branding/logo/](video-branding/logo/).

## 1. Brand

### Two blues and a violet

The company brand is blue; the product's accent is violet.

| Where | Colours |
|---|---|
| Cognecto logo | Gradient `#1F60C0` to `#0D4493`, solid `#114A9C` |
| App accent (`apps/web/src/styles.css`) | Violet `#5b50e8` (`brand-600`), `#6a60ee` (`brand-500`) |
| App favicon (`apps/web/public/favicon.svg`) | `#3b4cca`, between the two |

The videos lead with the company blue on everything we draw: the sting, title cards, lower thirds, end card and thumbnails.
The app's own colours appear only inside the recorded screen, where they are the real product.
The neutral app tokens (`ink`, `muted`, `line`, `canvas`) and the Inter font are shared by both, which holds the two together.

Recommendation, for later and outside this work: move the app accent from violet towards the brand blue, for example `brand-600` to `#114A9C` and `brand-500` to `#1F60C0`, with the `brand-50` to `brand-200` tints redrawn in blue.
Reasons: the product carries the company name and should look like it in demos and videos; the favicon is already half-way there; and the app's AI purple (`ai`, `#7a3ec8`) would then stand clearly apart from the accent instead of sitting next to it.
It is a small token change but touches every screen, so it needs its own decision and a visual check of the pastel tiles; nothing in the app changes now.

### Logo files

| File | What it is | Used on |
|---|---|---|
| `Group 310.svg` | Horizontal: mark and "cognecto" wordmark, blue, transparent | Title card, end card, thumbnails (white backgrounds) |
| `Group 253.svg` | Horizontal, white | Logo sting (blue gradient background) |
| `Group 312.svg` | Stacked: mark above the wordmark, blue | Spare, for square layouts |
| `Group 314.svg` | Mark only, blue | Lower third, phone-frame side panel |
| `Group 315.svg` | Mark only, white | Spare, for dark backgrounds |
| `Group 308.svg` | Mark only, white on a blue gradient circle | Channel avatar, if the channel does not already use one |

The SVG canvases have wide empty margins (`Group 310.svg` is 250 by 150 with the artwork in x 24.6 to 213.6, y 54.5 to 90.9).
The cards crop to the artwork with a nested `<svg viewBox="24.6 54.5 189 36.4">` around the logo, so the logo is placed by its visible edges; the files themselves are never edited.
Clear space around the logo: at least the height of the mark's top drop (about 30 percent of the logo height) on every side.
The wordmark is lowercase "cognecto"; in text we always write "Cognecto PMIS".

### Tokens

| Token | Value | Used for |
|---|---|---|
| `cog-blue-500` | `#1F60C0` | Gradient start, accent bar, links |
| `cog-blue-600` | `#114A9C` | Solid brand blue: contact line, playlist 0, lower third mark |
| `cog-blue-700` | `#0D4493` | Gradient end |
| `cog-gradient` | `linear-gradient(135deg, #1F60C0, #0D4493)` | Logo sting background, title card top bar |
| `cog-blue-50` | `#eaf1fb` | Soft tiles: end card slots, playlist 0 pill (new tint) |
| `cog-blue-200` | `#c4d6f1` | Tile borders (new tint) |
| `ink` | `#1f2430` | Titles and body text (app token) |
| `muted` | `#616a7a` | Secondary text (app token) |
| `line` | `#e6e8ee` | Chip and lower third borders (app token) |
| `canvas` | `#fbfbfd` | Background of the cards (app token) |
| Font | Inter 400, 600, 700, 800 | All text, self-hosted, rendered only after `document.fonts.ready` |

`#114A9C` on white has a contrast of about 9 to 1, so it is safe for text at any size.

### Playlist colours

Each playlist has a strong colour (number badge, thumbnail band, lower third bar) and a soft colour (title card pill, thumbnail panel).
Every strong colour carries white text at a contrast of at least 4.5 to 1.
Colour is never the only signal: the number and the playlist name are always shown beside it.

| Playlist | Strong | Soft | Source |
|---|---|---|---|
| 0 Start here | `#114A9C` | `#eaf1fb` | Cognecto blue |
| 1 Getting started | `#0e7490` | `#e8f6f9` | new |
| 2 Company setup | `#7a3ec8` | `#f3ecfd` | app (`ai`, `ai-soft`) |
| 3 Set up a building project | `#15803d` | `#edf9f0` | app (`ok`, `tile-mint`) |
| 4 Start from MS Project or Primavera | `#5b50e8` | `#f1f0fe` | app (`brand-600`, `brand-50`) |
| 5 Daily site work | `#c2410c` | `#fbf2ec` | new strong, app `tile-peach` |
| 6 Billing and money | `#be185d` | `#fdeef5` | new |
| 7 Monthly review and reports | `#a16207` | `#fcf6e6` | new |
| 8 Roads | `#475569` | `#f1f4f8` | new |
| 9 The 3D view | `#1f2430` | `#eef0f4` | app (`ink`) |
| 10 Connect other systems | `#4d7c0f` | `#f1f7e8` | new |

All of this goes into one file, `tools/help-videos/brand/brand.json`, read by every card and thumbnail page.

## 2. How a video is put together

| Part | Length | Sound |
|---|---|---|
| Logo sting | 2.5 s | Chime |
| Title card | the first narration line plus 0.6 s, at least 4 s | Voice reads the promise |
| Screen recording, with a lower third at each chapter | as recorded | Voice |
| End card | exactly 20 s | Voice names the next video in the first seconds, a quiet chime, then silence |

The parts are joined with 0.4 s cross-fades (`xfade=transition=fade`), and 0.5 s into the end card.
The sting and the title card fall into the first chapter, "00:00 Introduction", so the chapter rules in section 8 of video-series.md still hold.

There is one render per video.
Videos go straight to YouTube and the app embeds the YouTube player, so the same file serves both, and every licence question is a YouTube question only.

### Rendering cards from HTML

One page, `tools/help-videos/brand/cards.html`, draws every card from a manifest entry and `brand.json`: `?card=sting|title|lower-third|end&id=3.3&chapter=2`.
All motion is CSS animation, so it can be stepped exactly:

1. Playwright opens the page at 1920 by 1080, `deviceScaleFactor` 1, and waits for `document.fonts.ready` and the logo image to decode.
2. For each frame `f` at 30 fps it runs `document.getAnimations().forEach(a => { a.pause(); a.currentTime = f * 1000 / 30; })` and takes a PNG screenshot.
3. Still parts are rendered once and held with `-loop 1 -t <seconds>`.
4. Lower thirds are screenshot with `omitBackground: true`, so they are RGBA PNGs laid over the recording with `overlay=enable='between(t,<in>,<out>)'`.
5. ffmpeg joins sting, title card, recording and end card with `xfade` and `concat`, and encodes with the settings of generate-video.md (libx264, CRF 18, 30 fps, yuv420p, faststart).

The frames are exact and carry no screencast timing, so a re-render gives the same frames.
Thumbnails come from the same kind of page (section 8).

## 3. Logo sting (2.5 s)

1920 by 1080 on `cog-gradient`, with the white horizontal logo.
The mockup is [intro-frame.svg](video-branding/intro-frame.svg), the frame at 1.3 s.

| Element | Box (x, y, width, height) | Style |
|---|---|---|
| Background | 0, 0, 1920, 1080 | `cog-gradient`, plus a radial highlight of white at 8 percent, 1100 px wide, centred at 960, 440 |
| Logo (`Group 253.svg`, cropped to its artwork) | 585, 368, 750, 144 | White, centred |
| Line under the logo | centred, baseline y 600 | "PMIS", Inter 600, 44 px, white, letter spacing 0.3 em |
| Accent bar | 900, 640, 120, 6 | White at 60 percent, fully rounded |

| Time | Motion |
|---|---|
| 0.00 to 0.20 s | Gradient only |
| 0.20 to 0.90 s | Logo fades in and rises 24 px, ease-out cubic |
| 0.60 to 1.10 s | "PMIS" fades in |
| 0.80 to 1.30 s | Accent bar grows from the centre (`scaleX` 0 to 1) |
| 1.30 to 2.10 s | Hold |
| 2.10 to 2.50 s | Cross-fade into the white title card |

The chime starts at 0.20 s, with the logo.

## 4. Title card

Shown after the sting while the voice reads the promise.
The mockup is [title-card.svg](video-branding/title-card.svg).

| Element | Box or position | Style |
|---|---|---|
| Background | 0, 0, 1920, 1080 | `canvas` |
| Top bar | 0, 0, 1920, 12 | `cog-gradient` |
| Logo (`Group 310.svg`, cropped) | 96, 76, 300, 58 | Blue horizontal logo |
| Position in playlist | right edge at 1824, baseline y 116 | "Video 3 of 9 in this playlist", Inter 600, 26 px, `muted` |
| Playlist pill | 96, 288, auto width, 56 | Soft colour fill, text in strong colour, Inter 600, 26 px, radius 28 |
| Video number | 96, baseline y 500 | "3.3", Inter 800, 160 px, playlist strong colour |
| Title | 96, top 540, width 1500, at most 2 lines | Inter 700, 72 px, line height 84 px, `ink` |
| Promise | 96, top 740, width 1400, at most 2 lines | "After this video you can ...", Inter 400, 36 px, line height 50 px, `muted` |
| Chips | 96, 900, height 56 | "For: Project manager, QS" and "Watch first: 3.2", white fill, 1 px `line` border, Inter 600, 24 px |

Motion: pill, number, title, promise and chips each fade in and rise 16 px over 300 ms, starting 80 ms apart.
The page fails the render if the title or the promise needs a third line, so the manifest is fixed instead of the text shrinking.

## 5. Lower third (chapter title)

Shown at every chapter mark except the first, which the title card covers.

| Element | Box or position | Style |
|---|---|---|
| Panel | 24, 996, auto width (at most 640), 56 | White at 96 percent, 1 px `line` border, radius 12, shadow 0 6 px 18 px of `ink` at 14 percent |
| Mark (`Group 314.svg`, cropped) | after 16 px padding, 25 by 28 | Blue mark |
| Bar | 10 px after the mark, 4 by 28 | Playlist strong colour, fully rounded |
| Count | after the bar, 12 px gap | "2/5", Inter 600, 17 px, `muted` |
| Chapter title | after the count, 10 px gap | Inter 600, 24 px, `ink` |

Timing: slides in 24 px from the left and fades in over 250 ms, holds 3 s, fades out over 250 ms.
It sits low on the left, over the navigation's footer (the signed-in person) and, when a dialog is open, over the dialog's empty footer corner, so it covers no part of the screen the narration is about (changed 16 December 2026: the first, larger panel at y 880 to 960 covered the import dialog's rows).
Its bottom edge is 28 px above the frame, inside the zone of YouTube's player controls; they show only while the viewer moves the pointer, and the panel is on screen for 3.5 s.
YouTube's captions are drawn in the middle of the frame, clear of it.
The text is the chapter name from the manifest, the same words as in the description and the VTT chapters.

### Phone width recordings (playlist 5)

Site engineer videos are recorded at phone width, so the frame around them carries the branding.

- The phone screen is scaled to a height of 936 px (y 72 to 1008) and centred at x 960, with a 40 px corner radius and the lower third shadow; no drawn phone body.
- Background `canvas`, with the 12 px `cog-gradient` top bar.
- Left panel, x 96 to 680: the playlist pill, the number and the title at 40 px, then the chapter list, with the current chapter in the strong colour and the others in `muted`.
- Right panel, x 1240 to 1824: the blue horizontal logo, 260 by 50, bottom right at y 958.
- The chapter list replaces the lower thirds in these videos.

## 6. End card (20 s)

YouTube end screens can only use the last 5 to 20 seconds of a video, and the video must be at least 25 seconds long.
The end card is exactly 20 s, so every end screen element can stay for the whole card.
This replaces the 15 second darkened still first planned in section 8 of video-series.md.
The mockup is [end-card.svg](video-branding/end-card.svg).

| Element | Box or position | Style |
|---|---|---|
| Background and top bar | as the title card | `canvas`, 12 px `cog-gradient` bar |
| Logo (`Group 310.svg`, cropped) | 96, 72, 300, 58 | Blue horizontal logo |
| Finished line | right edge at 1824, baseline y 112 | "You finished 3.3 Import your BOQ from Excel", Inter 600, 26 px, `muted` |
| Heading | 96, baseline y 228 | "Keep going", Inter 700, 56 px, `ink` |
| Slot A, next video | 96, 272, 832, 468 | `cog-blue-50` fill, radius 24, 2 px `cog-blue-200` border |
| Slot A label | 96, baseline y 804 | "Next: 3.4 Categories", Inter 600, 30 px, `ink` |
| Slot B, playlist | 992, 272, 832, 468 | As slot A |
| Slot B label | 992, baseline y 804 | "Playlist: Set up a building project", Inter 600, 30 px, `ink` |
| Subscribe | circle, 96, 848, diameter 152 | `cog-blue-50` fill, 2 px `cog-blue-200` border |
| Subscribe line | 280, baseline y 912 | "Subscribe to Cognecto for new videos", Inter 600, 32 px, `ink` |
| Contact line | 280, baseline y 962 | "Contact the Cognecto team at info@cognecto.com", Inter 400, 26 px, `muted` |
| Website | right edge at 1824, baseline y 962 | "www.cognecto.com", Inter 600, 26 px, `cog-blue-600` |

Everything sits inside the 5 percent title-safe area (x 96 to 1824, y 54 to 1026), and the three end screen areas do not overlap, which YouTube requires.
In YouTube Studio the video element goes in slot A, the playlist element in slot B and the subscribe element on the circle.
The exact size of a YouTube end screen element at 1080p is not verified here; the slots are drawn larger than any element we expect, as soft tiles, so an element centred in its slot looks intended at any size.
Check this on the first upload and adjust the slot size in `brand.json` if needed.
The slot labels come from the "End card" column of section 4 in video-series.md, so the baked-in labels always match the elements set in Studio.

Motion: the card fades in over 0.5 s from the last screen; the slots, labels and subscribe row then fade in 100 ms apart; nothing moves after 1.5 s, so the end screen elements never sit over moving content.
Sound: the last narration line ("Next, watch video three point four, categories.") is read as the card comes in, then a quiet chime at 4.5 s, then silence.
A longer take of the line (over 4 s) moves the chime to the moment it ends.

The app embeds the same video; whether YouTube shows end screen elements inside an embedded player is not verified.
If it does not, the baked-in labels still tell the viewer what to watch next, and the app's own player page lists the next video.

## 7. Captions burned into social clips

YouTube gets the VTT from the pipeline as a separate track; nothing is burned in there.
Short clips cut for LinkedIn or WhatsApp get burned-in captions, because those players often start muted.

- Clips stay 16 by 9; a 9 by 16 cut is made only from phone width recordings (playlist 5), where the phone screen already fills the height.
- Style: Inter 600, white, on an `ink` box at 88 percent opacity, radius 12, padding 12 px by 20 px, at most 2 lines.
- 16 by 9: 44 px text, at most 42 characters a line, bottom of the box 96 px above the frame edge.
- 9 by 16: 52 px text, at most 32 characters a line, the box centred at 68 percent of the height, clear of the buttons those platforms draw at the bottom.
- Without `drawtext` (and so without the `subtitles` filter, which also needs freetype in this build), captions are rendered like the cards: `cards.html?card=caption&text=...` screenshot with `omitBackground: true`, one RGBA PNG per cue, laid over the clip with `overlay=enable='between(t,<start>,<end>)'` from the VTT cue times.

## 8. Thumbnails

1280 by 720, rendered by Playwright as a PNG (well under 2 MB) by `tools/help-videos/brand/cards.html`, the page that draws the cards, from the manifest entry and the poster frame.
The mockup [thumbnail.html](video-branding/thumbnail.html) shows the same layout with built-in samples (`?id=`).

| Element | Box or position | Style |
|---|---|---|
| Band | 0, 0, 1280, 16 | Playlist strong colour |
| Number badge | 56, 72, auto width, 84 | Strong colour fill, "3.3" in white, Inter 800, 52 px, radius 42 |
| Title | 56, top 196, width 584, at most 3 lines | Inter 800, 80 px, line height 88 px, `ink` |
| Playlist name | 56, baseline y 572 | Inter 600, 30 px, strong colour |
| Logo (`Group 310.svg`, cropped) | 56, 616, 260, 50 | Blue horizontal logo |
| Screen detail | 680, 72, 552, 520 | Soft colour panel, radius 24, with the cropped screen inset 24 px, radius 16, shadow |

Rules:

- Title: 2 to 5 words, at most 26 characters, a short form of the video title kept in the manifest as `thumbTitle` ("Import your BOQ from Excel", "Freeze the baseline", "Record site progress").
- The page lowers the title size from 80 to no less than 64 px to fit; if it still does not fit, the render fails and the manifest is fixed.
- At 80 px the title is about 22 px tall on a phone home feed and about 11 px in the "up next" list; anything smaller than the title (the playlist name, the logo) is a brand mark and need not be read.
- The bottom right corner (x 1100 to 1280, y 620 to 720) stays empty: YouTube puts the duration there.
- The screen detail is a crop of the poster frame, the one control or figure the video is about, at least 2 times larger than on screen; the manifest gives it as `thumbCrop: { x, y, width, height }` in recording pixels.
  Never a whole screen, which is unreadable at phone size.
  Phone width videos crop a tall part of the phone screen.
- Video 0.1 uses the Cognecto blue and the Portfolio screen.

## 9. Music and loudness

### Recommendation

No music under narration.
A short chime of our own under the logo sting, and a quieter one on the end card.
The chime is synthesised by ffmpeg, so we own it outright: no licence, no attribution and no Content ID claim.

```sh
ffmpeg -f lavfi -i "aevalsrc='0.22*sin(2*PI*659.25*t)*exp(-3*t)+0.16*gte(t,0.18)*sin(2*PI*987.77*(t-0.18))*exp(-3*(t-0.18))':s=48000:d=2.3" \
  -af "aecho=0.8:0.6:60|120:0.25|0.12,afade=t=out:st=1.6:d=0.7,aformat=channel_layouts=stereo" chime.wav
```

Two soft notes (E and B), a short echo and a fade; the product owner listens and we adjust the notes or decay once.

### If a music bed is wanted

Only under the sting and the end card, never under speech.

| Source | Licence terms | Confidence |
|---|---|---|
| YouTube Audio Library (in YouTube Studio) | Free for YouTube videos, monetised included; some tracks need an attribution line in the description; made for YouTube, so no Content ID claims expected | Confident for use on YouTube, which now covers the app too (it embeds the YouTube player) |
| Kevin MacLeod, incompetech | Creative Commons Attribution 4.0: commercial use allowed with the credit line he specifies | Licence confident; whether his tracks never draw Content ID claims unverified |
| Free Music Archive | A licence per track: only CC0 or CC BY tracks may be used; any "NC" (non-commercial) track may not be used on a company channel | Licence rules confident; check each track |
| Pixabay Music | Pixabay Content License: commercial use, no attribution | Licence confident; some tracks are registered in Content ID by their artists, so claims are possible (unverified how often) |
| Epidemic Sound, Artlist | Paid subscriptions with channel clearance against Content ID; a business plan is needed for a company channel | Unverified: plans, prices and terms change, read them before buying |

### Loudness targets

- Narration: -16 LUFS integrated, true peak -1.5 dBTP, as `encode.ts` already does with `loudnorm`.
- Keep the whole program at -16 LUFS integrated.
  YouTube turns louder videos down towards about -14 LUFS and is widely reported not to turn quieter ones up; 2 LU quieter is not noticeable for speech and leaves headroom on phone speakers.
  If listeners find it quiet beside other channels, master to -14 LUFS, true peak -1 dBTP, with a second two-pass `loudnorm`.
- Chime: momentary loudness at most -22 LUFS, true peak at most -6 dBTP, so it sits well under the voice.
- Optional bed: -24 LUFS short-term when alone; it fades out over 300 ms before the first word, so there is no ducking at all.
  The timeline is known from the mark log, so this is fixed `volume` automation, not a sidechain compressor.
- Check every render with `ffmpeg -i video.mp4 -af ebur128=peak=true -f null -`: integrated -16 plus or minus 1 LU, true peak at most -1.5 dBTP.

## 10. Channel organisation

The videos go to the existing "Cognecto" channel.

### Playlists, in this order on the channel page

Series playlists, title pattern "{number} {name} | Cognecto PMIS":

1. 0 Start here | Cognecto PMIS
2. 1 Getting started | Cognecto PMIS
3. 2 Company setup | Cognecto PMIS
4. 3 Set up a building project | Cognecto PMIS
5. 4 Start from MS Project or Primavera | Cognecto PMIS
6. 5 Daily site work | Cognecto PMIS
7. 6 Billing and money | Cognecto PMIS
8. 7 Monthly review and reports | Cognecto PMIS
9. 8 Roads | Cognecto PMIS
10. 9 The 3D view | Cognecto PMIS
11. 10 Connect other systems | Cognecto PMIS

Role path playlists (section 6 of video-series.md), title pattern "Path for {role} | Cognecto PMIS":

- Path for directors
- Path for project managers (buildings)
- Path for project managers (roads)
- Path for site engineers
- Path for quantity surveyors
- Path for planners

Every playlist is ordered by hand, in the order of the series map, with "add new videos to the top" off.
Each playlist description is one sentence on who it is for and the total runtime.
Playlists can be created and filled through the API (`playlists.insert`, `playlistItems.insert`), so the publisher does it from the manifest.

### Channel home

The channel is the existing Cognecto channel, handle `@cognecto-ai`.
Its trailer, home page sections and picture stay as they are (decided by the product owner, 16 December 2026).
The videos reach viewers through the playlists, search, the end screens and the app; nothing on the channel home is replaced or rearranged.

### Video title

As section 8 of video-series.md: "{task} | Cognecto PMIS {number}", for example "Import your BOQ from Excel | Cognecto PMIS 3.3".
The whole title stays under 100 characters, the YouTube limit, and the task part under 60.

### Description template

The publisher fills it from the manifest; the description limit is 5,000 characters.

```text
After this video you can {promise}.
For {roles}. Watch first: {needs.number} {needs.title} {needs.url}

Contact the Cognecto team at info@cognecto.com, www.cognecto.com.

Chapters
00:00 Introduction
{mm:ss} {chapter}
...

Good to know
- {limit 1}
- {limit 2}

Next: {next.number} {next.title} {next.url}
Previous: {previous.number} {previous.title} {previous.url}
This playlist: {playlist.url}
Your role path: {rolePath.url}
All Cognecto PMIS videos: {channelPlaylists.url}

The narration uses a synthetic voice.
All company names, people, projects and figures in this video are fictional.

#CognectoPMIS #ConstructionManagement #{topicHashtag}
```

YouTube shows the first three hashtags above the title, so there are exactly three, the last one per video (`#BOQ`, `#RABill`, `#RoadConstruction` ...).
Video links are known only after upload, so a link is added once its video is up: the publisher fills the links of earlier videos with `videos.update` after each upload.

### Tags

The total is limited to 500 characters; tags help search little, so keep them short.

- Every video: Cognecto PMIS, Cognecto, construction project management software, contractor software India, construction management India.
- Per video, 3 to 5 from the manifest `tags` (for 3.3: BOQ, bill of quantities, BOQ Excel import).

### Pinned comment template

Posted by the channel on each video and pinned in Studio (the API can post a comment but, as far as we know, cannot pin it):

```text
Questions about this video? Ask below and the Cognecto team will answer.
Next video: {next.number} {next.title} {next.url}
Want an account for your company? Contact the Cognecto team at info@cognecto.com.
```

### Upload settings

Set through the API on each upload where it allows, and once in YouTube Studio, Settings, Upload defaults, for the rest.

| Setting | Value |
|---|---|
| Visibility | Always private on upload; the product owner makes each video public by hand in YouTube Studio (ADR 0031) |
| Category | Education (`categoryId` 27) |
| Video language, and title and description language | English (India), `en-IN` |
| Captions | The pipeline's VTT uploaded with `captions.insert` as "English" (`en-IN`), never auto captions; certification "This content has never aired on television in the U.S." |
| Audience | Not made for kids (`selfDeclaredMadeForKids` false) |
| Licence | Standard YouTube Licence |
| Embeddable | Yes, the app embeds the player |
| Notify subscribers | Only for 0.1 (`notifySubscribers=false` on the other 47), so subscribers get one notification, not 48; 0.1 is still uploaded private |
| Comments | On, "Hold potentially inappropriate comments for review", sort by Top |
| Altered or synthetic content | No: the voice is synthetic but imitates no real person and shows nothing that could be taken for real events; verify against YouTube's current policy before the first upload |
| Paid promotion | No |
| Thumbnail | `thumbnails.set` with the rendered JPEG; needs a verified channel |
| End screen | Set in Studio from `out/videos/end-screens.md`: slot A the next video, slot B the playlist, subscribe on the circle |
| Cards | Set in Studio: at the first use of a term, a card to the video that explains it (section 8 of video-series.md) |

### Uploading through the YouTube Data API

The publisher uploads straight to YouTube; there is no copy in our bucket.
How it works and what it costs (`npm run videos:publish`, docs/generate-video.md, decision 7):

- Every upload is private, and the publisher never sets another visibility; the product owner makes videos public by hand.
  No API compliance audit is asked for (decided 16 December 2026).
  YouTube's policy restricts uploads from projects that have not been audited to private, so the first upload (3.3) checks that Studio still lets the product owner make it public.
- Quota: the default 10,000 units a day; an upload (`videos.insert`) costs 1,600, captions 400, the thumbnail, the playlist item and each description update 50, so a video takes about 2,150 and about 4 go up a day; the 48 take about 12 days.
  The upload workflow runs daily just after the quota resets at midnight Pacific time.
- Uploads are resumable; the publisher records each step and the returned video id in the manifest at once, so a stopped run carries on without uploading twice.
- Video links are known only after upload, so each description links only the videos already up, and the publisher updates earlier descriptions with `videos.update` as later videos arrive.
- End screens, cards and pinning a comment are not in the API, so the publisher writes a checklist for Studio (`out/videos/end-screens.md`: Studio link, the next video for slot A, the playlist for slot B, Subscribe).
- The app embeds private videos only for the signed-in channel owner, so test the embed with one unlisted video before launch day.
  Embed with `youtube-nocookie.com`, `rel=0` (related videos only from our channel), `cc_load_policy=1` and `cc_lang_pref=en`, and jump to a chapter with `start=`.

## 11. Voice and on-screen consistency

Rules that add to section 7 of video-series.md.

- One source of text: the title, promise, chapter names, end card labels and thumbnail title all come from the manifest; the description, cards, lower thirds and VTT chapters never carry their own wording.
- The voice reads the promise on the title card word for word, so the first words a viewer hears are the ones on screen.
- The voice never speaks over the sting; it starts 300 ms after the title card is fully in.
- A chapter starts with a 600 ms pause in the voice while the lower third comes in; the first sentence of a chapter says what the chapter does.
- Numbers of videos appear as "3.3" on screen, everywhere; never "3-3", "#3.3", "Ep. 3" or "Part 3".
  The voice says "video three point three".
- Sentence case for every title, chapter, label and thumbnail text, as in the app ("Import your BOQ from Excel", not "Import Your BOQ From Excel").
- The words to avoid in section 7 apply to cards, thumbnails and descriptions as well as to the voice.
- Brand blue only on what we draw around the screen; the recorded screen is never tinted, recoloured or framed in blue.
- The sample company is invented (`tools/help-videos/sample-company.ts`); the signed-in person shows as "You", so no person's name, email or phone is on screen, and other people keep the same invented names in every video.
- The cursor is always visible, the same pointer in every video; a click shows a 300 ms ripple in the app's `brand-500` at 40 percent, since it is part of the recorded screen.
- When the narration names a control, it gets a 3 px `brand-500` ring with a 6 px `brand-200` halo, injected by CSS for the length of that sentence; nothing else is highlighted.
- No zoom or pan in the recording; the viewport and scale factor of generate-video.md are chosen so text is readable without them.
- Masked values (phone numbers and the like) are replaced with neat text in recording mode ("+91 98XXX XXX01"), never blurred, so the frame stays sharp.
- No sound effects for clicks or typing.
- Spelling follows the app's UI labels; where the app has none, Indian English ("colour").
- The last narration line always names the next video by number and title, and it matches slot A of the end card.

## 12. What the product owner must supply

The logo is supplied (`~/Desktop/Cognecto/cogneto_logo/`, SVG, PNG and JPG); the SVGs are used, the PNGs (150 to 250 px) are too small for video.

1. Decided: "Cognecto PMIS" is read as written; the voice says "Cognecto" correctly, so the lexicon has no respelling.
2. Decided: the channel handle is `@cognecto-ai`; still needed, who can sign in to it (for the API consent and Studio).
3. Decided: the contact line is "Contact the Cognecto team at info@cognecto.com", on the end card and in every description.
4. Decided: the website is www.cognecto.com.
5. Decided (16 December 2026): the Google Cloud project uploads without the API compliance audit, on the default quota (about 4 videos a day), always private; the product owner makes each video public in Studio (section 10).
6. Confirmation that the channel is verified, so custom thumbnails work.
7. Decided: the channel trailer and home page stay as they are.
8. A listen to the chime, and approval of the mockups and the playlist colours.
9. Decided: there is no brand guide; the logo files and the colours above are the brand.
10. A decision, later and separately, on moving the app accent from violet to the brand blue (section 1).

## 13. What we decide

- Layout, motion and timing of the sting, title card, lower thirds, end card and thumbnails, within the tokens above.
- Which logo variant goes where, and the crop to the artwork.
- Playlist colours, unless the product owner changes them.
- Chime notes and levels, and no music under speech.
- Loudness targets and the checks on every render.
- Playlist names and order, title, description, tags and pinned comment templates.
- The publisher's upload order, the manifest fields for video ids, and the Studio checklist.
- The `thumbTitle`, `thumbCrop`, `tags` and end card targets of each video, added to the manifest with each script.
