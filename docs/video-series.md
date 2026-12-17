# Customer video series - content review and curriculum

The plan for the narrated help videos that go on YouTube for customers.
It reviews the tester guides as source for spoken narration, designs the series so a new customer can follow it from start to finish, and sets the rules every script follows.
The pipeline itself is in [generate-video.md](generate-video.md).

Audience: construction contractors in India - directors, project managers, site engineers, quantity surveyors and planners.
Many are not native English speakers and many watch on a phone.
English only.

## 1. Summary of findings

Ranked by impact on what we can publish.

1. **The project import track uses real customer files.**
   Steps 18, 20 and 22 run on `docs/samples/project.mpp` and `Mantri Flora - Finalised - JMC - 18.05.06.xls`.
   "Mantri" is a real Bengaluru developer, and every count in those steps (22 locations, 59 draft items, 166 activities, 46 items with no rate) comes from that customer's file.
   None of it can appear in a public video.
   The whole "Start from MS Project or Primavera" playlist needs synthetic `.mpp`, `.xer` and contract BOQ files made for recording, and the narration must be written to their counts.
2. **The seeded company is a demo tenant, and that shows on screen.**
   The pilot plan says Navkar shows no tester UI, which is true for the "?" buttons, but `demo: true` (`apps/api/src/db/seed/index.ts:33`) also gives the "Simulate Photon" button (`ObservationsPage.tsx:64`) and the on-screen sign-in code box.
   The seed also puts `.demo` emails on the "Users" page, `+91 90000 0000x` phone numbers on screen, and the observation model "photon-sample", version "demo-1", in the AI review queue (`history.ts:265`, `observations/sample.ts:70`).
   The recordings need a "recording" mode for the seed: demo tools off, `example` emails, masked phone numbers, and a real-looking model name.
3. **The seed holds real-world names.**
   "SH-17" is a real Karnataka state highway.
   The road variation's customer reference "KRDCL/SH17/SI-007" uses the initials of the Karnataka Road Development Corporation, a real public body, while the customer is "Deccan Expressways Pvt Ltd".
   "Skyline Developers", "Deccan Expressways", "Shree Ready Mix Concrete", "Kaveri Earthmovers" and "Navkar Infra Builders" may all match registered companies.
   We should rename them to clearly invented names, or check them, and put a "names and figures are fictional" line in every description.
4. **The guides cannot be read aloud.**
   They are written to prove behaviour to testers: "Prove that", "you should see", "sign in as", toast texts in quotes, menu paths with ">", error messages to provoke, shortcut numbers, ADR links.
   Only the "Actions" section is a usable script spine; "Why" gives good one-line explanations.
   "Checks" and "Known gaps" are tester-only everywhere.
   Steps 00, 17, 23 and 37 are tester-only as a whole.
5. **Ten customer topics have no guide at all.**
   The Portfolio and project Overview with live data, roles and who sees money, approval workflows, company and project settings, the cash forecast and cash flow, Item position, the Tasks page, and editing the BOQ in its grid.
   A director cannot learn the product from the guides alone: the guides show the director only an empty company (step 01).
6. **The pilot narration contradicts itself once.**
   It says "17 new BOQ items", then "12 BOQ items in 5 groups", without saying that 17 rows are 12 items plus 5 group headings.
   It also says "₹3.84 Cr", "1.1.a" and "Item No." in ways the voice will mangle, and it introduces "category" without saying what one is.
   Rewrites are in section 3.
7. **Core ideas are used before they are explained.**
   Baseline, S-curve, percentage points, slack, critical, allocation, certification, retention, chainage, and Photon all appear in the guides as if known.
   The introduction video and a first-use rule (section 7) fix this.
8. **Some steps are the wrong size for one video.**
   Steps 07, 12, 13, 14 and 16 each hold two or three videos' worth of work; steps 21, 25, 26, 27 and 34 are too small alone.
   Steps 34, 35, 36 and 37 say "Not yet hand-tested", so their videos must wait until a person has run them.
9. **Notation reads badly aloud.**
   Chainage ("3+850", "0+000 to 1+000"), schedule links ("After A1010SS+2d"), units ("Cum", "Nos"), money ("₹3.84 Cr"), codes ("V-001", "M-001", "P1-ST1"), multiplication ("quantity x rate"), ranges ("1-25%", "2.5+ pts") and menu paths ("Excel > Import log") all need the narration lexicon in section 7.
10. **Names of people and roles are inconsistent.**
    The screen says "Admin", the guides and demo say "director", the road pack shows the customer as "Employer", and the glossary says "customer" (and avoids "client").
    The series must say "the company admin, usually the director" once, and "employer" only on road videos.

## 2. Content review per step

Legend for the first column: **C** customer-relevant, **P** partly (some actions only), **T** tester-only.
"Fix" says what the narration must do differently from the guide.

| Step | Use | Problems when spoken to a customer | Fix |
|---|---|---|---|
| 00 Tester setup | P | Command line, `make`, `.env`, Mailpit, made-up numbers, "Demo users:" row, the on-screen code box, lockout checks. Only actions 4 to 9 (phone, code, resend, admin email and password) apply to customers. | Drop the tester parts. Use the sign-in flow in video 1.1, recorded in a non-demo company with the code entered off camera. Never show the code box. |
| 01 Empty company | P | Reads every tile at zero, which is dull and teaches nothing. "Director" vs the "Admin" label. "Read every card" has no spoken content. Settings tabs listed but not explained. | Ten seconds of the empty Portfolio in video 1.2 ("this is your first day"), then the seeded Portfolio. Settings tabs go to playlist 2. |
| 03 Create a building project | C | "Short unique code, for example `TST-01`" looks like a test code. Action 8 (tick projects for the team) belongs to user management, not project creation. "Vertical" is internal. | Code like "SKY-T1". Explain that the project type cannot be changed later. Say what happens if the customer is skipped ("Setup incomplete"). Move action 8 to video 2.1. |
| 04 Locations | C | "Hover the row and click the plus at its right" only makes sense on screen. "(two sheets)" describes an icon. "Allocations" used before it is explained. "5 locations have no allocations" warning appears with no explanation. | Say "point at a row: its buttons appear on the right". Explain the amber note in one line: "these floors have no work assigned yet; we fix that soon". |
| 05 BOQ import | C | "Sample file from this guide", "Checks" (revert refused, template), "Shortcut 85, 77, 87". Actions 9 to 11 (revert, import again) are an undo demo, not the happy path. | Pilot video 3.3 covers actions 1 to 8. The revert goes into video 4.6 "Undo an import". |
| 06 Assign quantities | C | "Item 2.2 (RCC M25)", "1,240 Cum", "248 Cum each": codes and units read badly. Action 5 repeats the same thing for six items: dead time. "Leaf item" idea implicit. | Show one spread and one single assignment on camera; the script assigns the rest off camera or with a sped-up "and so on" cut. Say "cubic metres". Explain "assign" once: "where on site this quantity will be built". |
| 06b Categories and stages | C | Opens on Company settings, a page most users never open, before showing why it matters. "These lists come with the product and cannot be changed yet" is a product limit. "Double-click the cell" is screen-only. | Start on the BOQ, show why (the stages offered when recording progress), then show the settings page as the reference. Do not narrate the limit. |
| 07 Schedule import and baseline | C | Too long for one video: import, link work, freeze, critical, re-import. "Data date", "slack", "critical", "S-curve", "baseline", "cost loading" unexplained. "Work planned for September 2026 ... shows late" depends on the clock. Toast with "₹..." placeholder. | Split into 3.6 (import and link) and 3.7 (baseline, delay, slack, critical). Fix the clock. Explain each term at first use. Drop action 11 (re-import) to a single sentence. |
| 08 Progress | C | "Have one JPEG photo taken with a phone (with location on)" is tester prep. "+12.5", "-2", "points", "S-curve", "Reason for the correction *" (asterisk). Two ideas: recording and correcting. | Split into 5.1 (record) and 5.2 (correct). Say "percentage points" once, then "points". Ship a real-looking site photo with EXIF in the recording assets. |
| 09 API key and observation | P | `curl`, JSON, ids from the address bar, idempotency, HTTP 201/401: all tester-only. "Photon" never introduced. | Video 5.3 starts with observations already received (sent through the API off camera). Video 10.1 shows creating and revoking a key, nothing technical. Introduce Photon as Cognecto's camera AI. |
| 10 People and BOQ approval | C | "This is a second project manager; the first is the one from step 00." "Have one more phone number". Two topics: people and approval. | Split: actions 1 to 4 into 2.1, actions 5 to 11 into 3.8. Explain why the submitter never approves. |
| 11 Measurement book | C | "Planning engineer of the demo company". Dimension list "Nos 1, Length 10, Breadth 8, Height 0.15" is fine spoken slowly, but "-0.45 (in red)", "Cum", "Nos" need the lexicon. "M-001". | Recording in 5.4 (site engineer), checking in 6.1 (project manager). Say "a deduction, like an opening, is a row with minus one in Nos". |
| 12 Running bill | C | Long. "Lower the Claimed quantity by 1" is test logic, not a reason a customer would do it. Retention, certification, "up to previous" unexplained. No GST (shortcut 50) will be asked about. | Split into 6.2 (terms and making a bill) and 6.3 (approval, certification, receipt). Give a reason for each edit ("the customer's engineer measured less"). Decide what to say about GST (open question). |
| 13 Variation | C | "<old> to <new>", "+40" in amber, "violet" colour, the bell text with placeholders. Two people, two browser profiles. Long. | Split into 6.4 (raise and submit) and 6.5 (approve and read the revised contract). Read the effect as words ("from 520 to 560 cubic metres, 40 more"). |
| 14 Monthly period | C | Long, three topics. "Pick a day in last month (the field does not take a future day)". Action 9 (late update, download again) is a test of the freeze. File names `period-report-customer.pdf`. | Split into 7.1, 7.2, 7.3. Record on the seed, where last month is open. Keep the late-update proof as one sentence: "work dated in a closed month never changes its report". |
| 15 Comments, tasks, notifications | C | Mailpit, "set the due date to yesterday" (a test trick for the overdue email), "Within the hour" timing. | Video 1.4. Show the bell and the task, say that emails follow. Do not show an email client. |
| 16 Road project | C | Chainage notation everywhere ("3+850", "0+000 to 1+000", "P1-ST1"), "LHS", "RHS", "WMM", "B2". The "Employer" label is not explained. Entry 3 is a deliberate refusal. Far too long for one video. | Split into four road videos (playlist 8). Explain chainage once. Keep the refusal: it is the clearest way to show "a stretch reported twice counts once". |
| 17 Fresh company | T | Command line, `make test-company`. Only "add a project manager with no project" and "they see only their projects" matter. | Fold into 2.1. |
| 18 Project from a schedule file | C | Real customer file, counts tied to it, "Wait while the converter reads it", outline roles is a hard idea. | Video 4.1 with a synthetic file. Explain outline levels with one picture-like sentence: "level 2 is your trade, level 3 the work item, level 4 the tower". |
| 19 Setup card and data gaps | C | Counts from the real file. `?missing=rate` in the guide. "Blocks: ..." lists read badly. | Video 4.2, with the synthetic project. Also used by the manual path: a project without a customer shows the same card (mention in 3.1). |
| 20 BOQ import with pairing | C | Real customer file (name visible in the wizard and the import log). Pairing, ties and "NN% match" are hard to follow. | Video 4.3 with a synthetic contract BOQ. Show one proposed pair, one tie, then confirm. Skip the second round of proposals unless it happens. |
| 21 Allocation links pending work | C | "Item 1.1.1.1" spoken is "one point one point one point one". Small. | Merge into 4.4 with the "Allocate the work" filter. Name the item, not its code. |
| 22 Schedule re-import and formats | C | Repo path `services/schedule-converter/src/test/resources/p6/p6-sample.xer`, "converter", "After A1010SS+2d", "Unique ID". | Video 4.5 with a synthetic P6 file named like a customer's. Say "starts 2 working days after A1010 starts". |
| 23 Converter down | T | `docker compose stop`. | Drop. If customers ever see "The schedule converter is not running", answer it in a help article, not a video. |
| 24 Clear the gaps, then revert | P | Fixing gaps and reverting a project import are customer tasks; the code-reuse check and the archived URL are tests. | Fixing gaps into 4.2, revert into 4.6. |
| 25 Open the 3D view | C | "Laptop with a graphics chip", "Cognecto Heights" (hand-test project), the road entry point. Small. | Merge 25 to 27 into 9.1. Put the browser and graphics needs in the description. |
| 26 Draw the footprint | C | Map opening "on the whole country" is a gap symptom. "m²". Keyboard shortcuts. | In 9.1, start from a project with a site boundary so the map opens on the site. Say "square metres". |
| 27 Floors and heights | C | "3.6 m", "3.0 m", "3.3 m" fine; "the '-' and '+' buttons" read as "the minus and plus buttons". | In 9.1. |
| 28 Read the scene | C | Legend "1-25%", "Over 5 pts behind plan", keys "1 to 4". Mostly visual: narration must say what to look for. | Merge with 31 into 9.2. Say "one to twenty-five percent", "more than five points behind plan". |
| 29 Floor panel | C | "Photon" tab, "pts". | Merge with 30 into 9.3. |
| 30 Act from the panel | C | "the address gains `thread=`" is a test detail. | In 9.3; drop the address detail. |
| 31 Colour modes | C | Legends full of ranges and "+" ("2.5+ pts", "5+ pts", "10+ pts"). | In 9.2; read one legend fully, summarise the others. |
| 32 Time slider | C | "Plan only", hatched area: visual. | Merge with 33 into 9.4. |
| 33 Table, full screen, link | C | The copied address shows the recording host (`localhost:5190`). | In 9.4. Record against a public-looking host, or cut the address bar out (see section 8). |
| 34 Edit the model | C | "Not yet hand-tested". Short. | Video 9.5, after a hand test. |
| 35 Road setup and scene | C | "Not yet hand-tested". "mm", "True scale" vs "Exaggerated". | Merge with 36 into 9.6, after a hand test. |
| 36 Road tools | C | "Not yet hand-tested". "BC", "Alt-click", `pm@navkar.demo`, "20+310 to 20+610". | In 9.6. Say "Alt and click". Show the failed compaction test story from demo script section 6a. |
| 37 Roles and tablet | T | Custom role made on the command line, window resizing. | Drop. One sentence in 9.3: "a site engineer sees the same panel, without amounts". |
| director.md | P | The "Who this is" and "day to day" lists are good customer material. "Checks for testers", `make`, ADRs are not. | Source for the introduction, video 1.2 and the director path. |
| project-manager.md | P | Same pattern; the day-to-day list is a good outline for the project manager path. | Source for the project manager path. |
| site-engineer.md | P | Good list of what is hidden from the role ("no rate, amount or budget columns"). Shortcut 112 (no site engineer home) affects what video 1.1 shows them. | Source for 5.x and the site engineer path. |
| known-gaps.md | T | A list of product limits by shortcut number. | Never narrated. A few limits a customer will hit go in descriptions under "Good to know" (section 8). |
| README, _template | T | Tester instructions. | Not used. |

### Problems that run through every step

- Tester verbs: "Prove that", "Check", "Read", "you should see", "sign in as", "the admin from step 00".
  Narration says what the viewer does and why, in the second person: "Click Check rows. Nothing is saved yet."
- Quoted UI labels.
  The guides quote every label ("Click "Save draft""), which a voice cannot show.
  Say the label as plain words, and only labels the viewer needs to find; the click highlight does the rest.
- Menu paths with ">": "Company settings > Users" becomes "open Company settings, then Users".
- Toast messages quoted in full: the voice should not read toasts; the viewer sees them.
  Say the outcome instead: "The bill is saved as a draft."
- Error messages provoked on purpose ("is refused with ..."): leave them out, except where the refusal is the lesson (a stretch reported twice, the submitter cannot approve).
- Placeholders ("<month>", "<n>", "<admin name>", "N days late") must be resolved to the real values of the recording.
- Colour as the only signal ("in amber", "violet", "in red"): always pair it with words, as the product does.
- Every "Why" line is written for someone looking for a bug.
  Turn the useful ones into one spoken reason: "Progress is never overwritten, so a correction is a new entry with a reason."

## 3. Pilot narration review with rewrites

The pilot is good: short sentences, second person, a reason for each step, and the right level of detail.
Its pace (about 110 words in 1:48) leaves room for the screen.
The problems are a contradiction, a few words the voice will read badly, and two ideas that arrive unexplained.

| # | As rendered | Problem | Rewrite |
|---|---|---|---|
| 1 | "Your BOQ lists the work items of a project, with their quantities and rates." | "BOQ" used before it is spelled out. Fine after the introduction, but each video must stand alone on YouTube. | "Your B O Q, the bill of quantities, lists the work of a project, with each item's quantity and rate." |
| 2 | "You can bring it in from the Excel file you already have." | Good. | Keep. |
| 3 | "In your project, click BOQ in the project menu." | Good. | Keep. |
| 4 | "This project has no BOQ yet. Click Import Excel." | Good. | Keep. |
| 5 | "Your file can keep its own layout, so there is nothing to retype." | Good promise. | Keep. |
| 6 | "Click Choose file, and pick your BOQ." | Good. | Keep. |
| 7 | "This file has a title and a blank row above its headers. The wizard finds them by itself: Headers on row 4." | "The wizard" not introduced. "Headers on row 4" quoted label read as a fragment. | "This file has a title and a blank row above its column headings. The import finds the headings by itself, on row 4." |
| 8 | "Each column is matched by its header. Code comes from Item No., and BOQ item from Description of Item." | "Item No." is read as "item no". "BOQ item from Description of Item" sounds circular. | "Each column is matched by its heading. The item code comes from Item Number, and the item name from Description of Item." |
| 9 | "Below, First rows of the file shows how your rows are read. If a match is wrong, choose another column." | "First rows of the file shows" is a quoted label in a sentence: hard to parse. | "Below, you see the first rows of your file as they will be read. If a column is matched wrongly, pick the right one here." |
| 10 | "Nothing is saved yet. Click Check rows, and every row is checked first." | "checked first" repeats "nothing is saved yet". | "Nothing is saved yet. Click Check rows to check every row first." |
| 11 | "The tiles count what will happen: 17 new BOQ items, no updates, one row with no change, and no errors." | 17 here, 12 later (row 16), with no explanation. | "The tiles count what will happen: 17 new lines, which are 12 work items and their 5 group headings. No updates, one row left as it is, and no errors." |
| 12 | "The warning says some items have no category yet. They still record progress, as Started and Completed." | "Category" is new and unexplained. | "The note says some items have no category yet. A category, such as Structure or Finishes, decides the stages you report progress by. Without one, an item simply reports Started and Completed, and you can set it later." |
| 13 | "Click No change. Row 12 is a subtotal, and it is left out on purpose, so your BOQ value is never counted twice." | "Click No change" is a filter, not an action; good reason. | "Open the row left as it is. Row 12 is the earthwork subtotal. It is left out on purpose, so your B O Q value is never counted twice." |
| 14 | "Everything is right. Click Import 17 rows." | Good. | "Everything looks right. Click Import 17 rows." |
| 15 | "Your BOQ is ready. Items keep your codes, and letters under an item become its sub-items, like 1.1.a." | "1.1.a" will be read as a decimal or as "one dot one dot a". | "Your B O Q is ready. Every item keeps your code. Lines lettered a, b and c under an item become its sub-items." |
| 16 | "The tiles show the BOQ value, ₹3.84 Cr, over 12 BOQ items in 5 groups." | "₹3.84 Cr" needs normalising; "BOQ" three times in a row. | "The tiles show the total value, three point eight four crore rupees, over 12 items in 5 groups." |
| 17 | "Scroll right for each amount and status." | Fine if the video scrolls while it is said. | "Scroll right to see each item's amount and status." |
| 18 | "Every item starts as Draft, and stays editable until you submit it for approval." | Leaves out what happens after approval, which is the point of the next videos. | "Every item starts as a draft. You can change it freely until the B O Q is approved. After that, changes go through a variation." |
| 19 | "Made a mistake? Every import is kept in the Import log, under Excel, and can be reverted from there." | "Reverted" is a developer word. | "Made a mistake? Every import is kept in the Import log, in the Excel menu, and you can undo it from there." |

Add a closing line and end card: "Next, we assign each item's quantity to the floors where it will be built."
Add the first chapter title in plain words: "Open the B O Q" is good; "Match the columns" and "Check the rows" are good; "Import" could be "Import and review".

## 4. Series map

Eleven playlists, 48 videos, about 2 hours 18 minutes in all.
Numbers are "playlist.video", so "3.3" is the third video of playlist 3; use them in titles and end cards.
The source column names guide step ids and action numbers ("07 a1-8" is step 07, actions 1 to 8); "gap" means there is no guide yet (section 9).

### Start states

Each video names a start state.
The recording script builds it through the API before recording, on the e2e stack, with the clock fixed.
The building states B0 to B9 are built by `tools/help-videos/states.ts` (`buildState("B3")`), each from the one before, for the sample company of `tools/help-videos/sample-company.ts` instead of SEED; B2c is B2 with categories set, the start of video 3.5, and B7m is B7 with measurement M-001 submitted, the start of video 6.1.
In B7 the observations come from a camera AI system through the public API, with an API key the director made, never from the demo company's "Simulate Photon" button.
SEED is the rich sample company (`createRichCompany()`).
The states of playlists 4 and 8 are built the same way by `tools/help-videos/states-import.ts` (`buildImportState("M2")`, `buildRoadState("R2")`), with the invented files of `tools/help-videos/import-files.ts` (finding 1): M1c is M1 with its customer set, the start of video 4.3; R1b is R1 with the road BOQ, and R2p is R2 with the progress of video 8.3, the start of video 8.4.
The API takes "today" from the real clock, so those videos are recorded on the real day, with the browser clock fixed at 10:30 that day in India, and the sample schedule is moved by whole weeks so it always starts 8 to 14 days before the recording day: the screens read the same on any day, only the dates move, and the narration reads no date or count of days.

| State | What exists |
|---|---|
| F0 | A new non-demo company with only its admin; no projects. |
| SEED | The seeded company in recording mode (section 8), reset on the recording day, so last month's period is open and the month before is closed. |
| B0 | SEED plus a new empty building project for the building customer. |
| B1 | B0 plus the location tree: Main site, Block A, Tower 1, Floor 1 to Floor 5. |
| B2 | B1 plus the BOQ imported from the building BOQ sample. |
| B3 | B2 plus categories set and every item assigned to locations. |
| B4 | B3 plus the schedule imported and work linked. |
| B5 | B4 plus the contract baseline frozen. |
| B6 | B5 plus the BOQ approved. |
| B7 | B6 plus progress at Floor 1 and some observations received through the API. |
| B8 | B7 plus one approved measurement, payment terms with 5 percent retention. |
| B9 | B8 plus running bill 1 submitted. |
| M1 | SEED plus "Tamarind Grove", created from the invented MS Project file, customer not set. |
| M2 | M1 with its customer, plus the invented contract BOQ imported with pairing. |
| R0 | SEED plus a new empty 10 kilometre road project, "Hosakere Bypass". |
| R1 | R0 plus stretches every 2.5 kilometres and a box culvert. |
| R2 | R1 plus the road BOQ, and WMM spread over the stretches. |
| R3 | R2 plus progress over a few ranges and the alignment imported. |
| T0 | SEED plus a building project with a site boundary, a tower with floors, assigned work, a linked schedule and progress, and no 3D shapes. |

### Playlist 0 - Start here (everyone)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 0.1 | Cognecto PMIS in 3 minutes - what it does and how this series works | Say what the product does, who does what in it, and which videos to watch | All | - | SEED | gap; director.md, project-manager.md, site-engineer.md, demo-script 1 | 2:45 | Who it is for; One set of records; Who does what; How to use this series | 1.1, and the role path playlists |

### Playlist 1 - Getting started (everyone)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 1.1 | Sign in with your phone and find your way around | Sign in, pick a project, use the menu and sign out | All | 0.1 | SEED | 00 a4-9, 01 a1, 03 (menu) | 2:30 | Sign in with a code; The sidebar; Pick a project; The project menu; Sign out | 1.2 for managers, 5.1 for site engineers |
| 1.2 | The Portfolio - your company at a glance | Read every project's status, money position and what needs attention | Director, PM | 1.1 | F0, then SEED | 01 a1-2, gap; demo-script 1 | 3:30 | Your first day; Project status and the plan marker; Money position; Needs attention; Approvals waiting; Cash flow vs budget | 1.3 |
| 1.3 | The project Overview - one project at a glance | Read a project's status, S-curve, milestones, floors and cash flow | PM, director | 1.2 | SEED | gap; demo-script 1b, 3; 19 a1-2 | 3:30 | Status and projected finish; The S-curve; Milestones and hindrances; Floors by tower or the road map; Cash flow; The setup list | 1.4 |
| 1.4 | Comments, mentions and tasks - work together on a record | Comment on a record, mention someone, turn a comment into a task and close it | All | 1.1 | B3 | 15 a1-5, a7-10 | 3:30 | Comment on a B O Q item; Mention a person; Make a task; The bell; Your tasks; Email settings | 2.1 for directors, 3.1 for project managers |

### Playlist 2 - Company setup (director)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 2.1 | Add your team and give them their projects | Add people with a role and choose which projects each one sees | Director | 1.1 | SEED | 10 a1-4, 03 a8, 17 a5-7 | 3:00 | The Users page; Add a person; Choose their projects; What each person sees | 2.2 |
| 2.2 | Roles - what each person may do and which amounts they see | Read the three built-in roles, make your own role, and hide money from it | Director | 2.1 | SEED | gap; demo-script 5b; site-engineer.md (fields) | 3:00 | The three built-in roles; What a role may do; Amounts a role sees; Make a new role; Seeing it as that person | 2.3 |
| 2.3 | Approval workflows - who approves what | Set who approves B O Q, variations, measurements and bills, with an extra step above an amount | Director | 2.2 | SEED | gap; 01 (Approvals tab), demo-script 1 and 2 | 2:30 | The default: one step; Add a step from an amount; The submitter never approves | 2.4 |
| 2.4 | Company defaults, home screens and parties | Set the defaults every project follows, arrange the home screens, and find your customers and vendors | Director | 2.3 | SEED | 01 a3-4, gap; demo-script 1 and 5 | 3:00 | General defaults; Working calendar and holidays; Home screens; Parties | 3.1, or 10.1 if you use camera AI |

### Playlist 3 - Set up a building project (project manager)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 3.1 | Create a building project | Create a project with its customer and dates | PM, director | 1.1 | SEED | 03 a1-7 | 2:00 | Building or road; Name, code and customer; Create; If you skip the customer | 3.2 |
| 3.2 | Build the location tree - site, building, towers and floors | Lay out where the work happens, and copy typical floors in one go | PM | 3.1 | B0 | 04 a1-6 | 2:30 | Add the site; Building and tower; The first floor; Duplicate floors; Rename and delete | 3.3 |
| 3.3 | Import your BOQ from Excel | Bring in your B O Q in its own layout, checked row by row | PM, QS | 3.2 | B1 | 05 a1-8 (pilot) | 2:15 | Open the B O Q; Choose your file; Match the columns; Check the rows; Import and review | 3.4 |
| 3.4 | Categories - how each item's progress is reported | Give items a category so the site reports by stage, such as shuttering or slab cast | PM, QS | 3.3 | B2 | 06b a1-5 | 2:00 | Why categories matter; Set a category; The stages you will see; Where the lists live | 3.5 |
| 3.5 | Assign BOQ quantities to floors and towers | Place each item's quantity at the locations where it will be built | PM, planner | 3.4 | B2 with categories | 06 a1-6 | 2:30 | Why assign; Spread over many floors; One location; Check what is left | 3.6 |
| 3.6 | Import your schedule and link it to the BOQ | Bring in your programme from Excel, MS Project or Primavera and link activities to work | PM, planner | 3.5 | B3 | 07 a1-8 | 3:00 | Import the schedule; Check and import; Read an activity; Link work | 3.7 |
| 3.7 | Freeze the baseline - delay, slack and the critical path | Freeze the plan you measure against, and read delay, slack and critical activities | PM, planner | 3.6 | B4 | 07 a9-10 | 3:00 | What a baseline is; Freeze it; The planned S-curve; Delay and pushed by; Slack and critical | 3.8 |
| 3.8 | Get the BOQ approved | Submit the B O Q, approve it as another person, and see it confirmed | PM, QS, director | 3.7 | B5 | 10 a5-11 | 2:30 | Submit for approval; Who decides; Approve; Confirmed items | 3.9 |
| 3.9 | Project settings - the rules of one project | Set the review period, thresholds and the customer for one project | PM | 3.8 | B6 | gap; demo-script 5 (optional part), 19 a6 | 2:30 | Company default or project's own; Review period and close day; Thresholds; Customer | 5.1, or 4.1 if you plan in MS Project |

### Playlist 4 - Start from MS Project or Primavera (project manager, planner)

Recorded only with synthetic files (finding 1).

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 4.1 | Create a project from your MS Project file | Turn your schedule file into a project with locations, draft items and activities | PM, planner | 3.1 | SEED | 18 a1-8 | 3:30 | Upload the file; What each outline level is; Issues to check; Preview; Create | 4.2 |
| 4.2 | The setup list - fill in what your file did not have | Read what is missing, what it blocks, and fix it from the links | PM | 4.1 | M1 | 19 a1-6, 24 a1-4 | 3:00 | To fix and warnings; What each gap blocks; Fix links; Set the customer | 4.3 |
| 4.3 | Import the contract BOQ and pair it with the draft items | Bring in the contract rates and quantities without breaking the schedule's links | PM, QS | 4.2 | M1 with customer set | 20 a1-9 | 4:00 | Why pairing; Proposed pairs; Ties you choose; Confirm and import | 4.4 |
| 4.4 | Assign the work and watch activities link themselves | Assign quantities so waiting activities link to their work | PM, planner | 4.3 | M2 | 21 a1-6 | 2:00 | Activities waiting for work; Add a quantity; Spread over towers; Back on the schedule | 4.5 |
| 4.5 | Bring a Primavera or MS Project schedule into an existing project | Import P6 or MS Project into a project, keep activity IDs and lags, and re-import updates | Planner | 3.6 | B3 | 22 a1-8 | 3:00 | Supported files; Activity IDs and codes; Lags; The file's calendar; Importing again | 4.6 |
| 4.6 | Undo an import | Undo a wrong B O Q, schedule or project import from the Import log | PM | 3.3 | B2, then M1 | 05 a9-10, 24 a5-10 | 2:30 | The Import log; Undo a B O Q import; When undo is refused; Undo a whole project import | 5.1 |

### Playlist 5 - Daily site work (site engineer)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 5.1 | Record progress by stage or quantity, with photos | Report today's work at a floor, with photos | Site engineer, PM | 1.1 | B6 | 08 a1-7 | 3:00 | Open Progress; Choose the location; By stage; By quantity; Add photos; What moved | 5.2 |
| 5.2 | Correct progress without losing history | Fix a wrong entry with a correction and a reason, and read a floor's history | Site engineer | 5.1 | B7 | 08 a8-12 | 2:00 | Record from the floor; A correction with a reason; The history; Photos | 5.3 |
| 5.3 | AI observations - accept or reject what the camera saw | Review AI estimates and accept or reject each one | Site engineer, PM | 5.1 | B7 | 09 a8-10; demo-script 4 | 3:00 | What Photon sends; The review queue; Reported against AI; Accept; Reject with a reason | 5.4 |
| 5.4 | Record a measurement in the measurement book | Measure work with dimensions and deductions and send it for checking | Site engineer, QS | 5.1 | B7 | 11 a1-6 | 3:00 | Why measure; Dimension rows; A deduction; Save and submit for checking | 6.1 for managers, 9.3 for site engineers |

### Playlist 6 - Billing and money (project manager, QS, director)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 6.1 | Check measurements and read Item position | Approve a measurement and see scope, progress, measured and billed side by side | PM, QS | 5.4 | B7 with a submitted measurement | 11 a7-10; 13 a12; gap | 2:30 | Your tasks; Approve the measurement; Item position columns | 6.2 |
| 6.2 | Make a running bill from approved measurements | Set payment terms and make a cumulative bill | PM, QS | 6.1 | B8 | 12 a1-5 | 3:30 | Payment terms and retention; New bill; Up to previous, this bill, up to date; Adjust a claim; Submit | 6.3 |
| 6.3 | Bill approval, certification and receipt | Approve the bill, record what the customer certified and the money received | PM, QS, director | 6.2 | B9 | 12 a6-10 | 3:30 | Approve before it goes out; Record the certification; Certified less, with a reason; Record the receipt; The bills list | 6.4 |
| 6.4 | Raise a variation on a confirmed BOQ | Change a confirmed quantity or rate through a variation and submit it | PM, QS | 3.8 | B6 | 13 a1-8 | 3:00 | Why the B O Q is locked; Raise variation; Add lines; Submit; Pending on the B O Q | 6.5 |
| 6.5 | Approve a variation and read the revised contract value | Approve a variation and see original, current and revised values | PM, director | 6.4 | B6 with V-001 submitted | 13 a9-12 | 2:30 | The task; Approve all or part; Original and current; Revised contract value | 6.6 |
| 6.6 | Cash flow and the cash forecast | Read when money is expected in, line by line, and what moves it | Director, PM | 6.3 | SEED | gap; demo-script 5a | 3:00 | Cash flow on the Overview; Still expected; The forecast lines; Payment terms move dates | 7.1 |

### Playlist 7 - Monthly review and reports (project manager, director)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 7.1 | Open the month and set targets | Open a period and commit to targets proposed from the plan | PM | 3.7 | SEED | 14 a1-4 | 3:00 | Plan, target and achieved; Carried-over work; Set a target | 7.2 |
| 7.2 | Items behind target - reasons and recovery actions | Record why work fell behind and who will recover it, by when | PM, site engineer | 7.1 | SEED | 14 a5-6, a10-11 | 3:00 | The Behind filter; Record a reason; A recovery action is a task; Next month's review | 7.3 |
| 7.3 | Close the month and download the reports | Freeze the month and share the customer and internal reports | PM, director | 7.2 | SEED | 14 a7-9 | 2:30 | Close and freeze; The customer report; The internal report; Late updates | 8.1 for roads, 9.1 for 3D |

### Playlist 8 - Roads (project manager, site engineer)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 8.1 | Create a road project and split it into stretches | Set up a road by length, split it by chainage and add structures | PM | 3.1 | SEED | 16 a1-4 | 3:00 | Chainage in one minute; Create the road; Split by length; Add a culvert | 8.2 |
| 8.2 | Road BOQ - assign work by layer and stretch | Import the road B O Q and spread a layer over the stretches | PM, QS | 8.1 | R0 with stretches | 16 a5-6 | 2:30 | Import the road B O Q; Spread over stretches; Choose the layer | 8.3 |
| 8.3 | Record road progress over a chainage range | Report a layer done over a range, per side, and correct a failed stretch | Site engineer, PM | 8.2 | R2 | 16 a7 | 3:30 | From and to chainage; Left, right or both sides; Reported twice counts once; A correction with a reason | 8.4 |
| 8.4 | Import the alignment and read the road map | Put the road on the map and see each layer's progress along it | PM, director | 8.3 | R2 with progress | 16 a8-9 | 2:30 | Import the alignment; Kilometre posts; Layers on the map; Click a stretch | 9.6 |

### Playlist 9 - The 3D view

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 9.1 | Build a tower's 3D model in a minute | Trace the footprint, set floor heights and build the model | PM | 3.5 | T0 | 25, 26, 27 | 4:00 | Open the 3D view; Trace the footprint; Ground floor and heights; Save and build | 9.2 |
| 9.2 | Read the building in 3D - colours, views and explode | Read progress, variance, schedule and AI by colour, and move around the model | All | 9.1 | SEED (Neelvana Residency) | 28, 31 | 3:30 | Progress colours; Camera views; Explode and isolate; Four colour modes | 9.3 |
| 9.3 | The floor panel - check and act on one floor | Open a floor's figures and record progress, comments and tasks from it | All | 9.2 | SEED (Neelvana Residency) | 29, 30; 37 (one line) | 3:30 | Select a floor; The four tiles; The tabs; Record progress here; Comment and task | 9.4 |
| 9.4 | Replay the job month by month, and share a view | Replay plan against work done, use the table and full screen, and share a link | PM, director | 9.2 | SEED (Neelvana Residency) | 32, 33 | 3:00 | Play the timeline; Plan only after today; The table; Full screen; Share a link | 9.5 |
| 9.5 | Change the 3D model | Correct the footprint or floor heights without losing progress | PM | 9.1 | SEED (Neelvana Residency) | 34 (run by script, 17 December 2026) | 1:30 | Edit model; Change a height; Save and build | 9.6 |
| 9.6 | Roads in 3D - layers, section cut and fly along | Set the road's cross-section and see what is laid under the surface | PM, director | 8.4 | SEED (Hemavati Link Road) | 35, 36 (run by script, 17 December 2026); demo-script 6a | 4:00 | Set the cross-section; Peel the layers; Section cut; The failed compaction test; Fly along | 10.1 |

### Playlist 10 - Connect other systems (director)

| No. | YouTube title | After this you can | Role | Needs | Start | Source | Length | Chapters | End card |
|---|---|---|---|---|---|---|---|---|---|
| 10.1 | Connect a camera AI system with an API key | Create a key for Photon or another system, and revoke it | Director | 2.4 | F0 | 09 a1-3, a11 | 2:00 | What a key is for; Create a key; Copy it once; Revoke | 0.1 (the series) |

### Merged, split and dropped

- Merged: 25 + 26 + 27 (9.1), 28 + 31 (9.2), 29 + 30 (9.3), 32 + 33 (9.4), 35 + 36 (9.6), 05 revert + 24 revert (4.6), 19 + 24 gaps (4.2), 21 kept short (4.4).
- Split: 07 (3.6, 3.7), 08 (5.1, 5.2), 10 (2.1, 3.8), 11 (5.4, 6.1), 12 (6.2, 6.3), 13 (6.4, 6.5), 14 (7.1, 7.2, 7.3), 16 (8.1 to 8.4).
- Dropped: 00 (except sign-in), 17 (folded into 2.1), 23, 37 (one line in 9.3), every "Checks" and "Known gaps" section.

### Runtime by playlist

| Playlist | Videos | Runtime |
|---|---|---|
| 0 Start here | 1 | 2:45 |
| 1 Getting started | 4 | 13:00 |
| 2 Company setup | 4 | 11:30 |
| 3 Set up a building project | 9 | 22:15 |
| 4 Start from MS Project or Primavera | 6 | 18:00 |
| 5 Daily site work | 4 | 11:00 |
| 6 Billing and money | 6 | 18:00 |
| 7 Monthly review and reports | 3 | 8:30 |
| 8 Roads | 4 | 11:30 |
| 9 The 3D view | 6 | 19:30 |
| 10 Connect other systems | 1 | 2:00 |
| **Total** | **48** | **about 2:18:00** |

Suggested release order: 0, 1, 3, 5, 6, 7 first (the core building story, 27 videos, about 76 minutes), then 2, 8, 9, 4 and 10.

## 5. Introduction video draft narration

Video 0.1, about 370 words, 2:45 at 135 words a minute.
Screen notes are in brackets; they are not read.

**Who it is for**

[Portfolio of the seeded company, slow pan.]
Welcome to Cognecto P M I S.
It is project management software for contractors who build buildings and roads.
Directors, project managers, quantity surveyors, planners and site engineers all work in it, each with their own view.

**One set of records**

[Project Overview of the building project.]
Everything starts with your company.
Your company has projects, and each project is either a building or a road.
[Locations screen, the tree.]
First, you set out where the work happens.
On a building, that is the site, the towers and the floors.
On a road, it is the chainage, the distance along the road, split into stretches.
[B O Q screen.]
Next comes the B O Q, the bill of quantities.
It lists every item of work with its quantity and rate.
You import it from the Excel file you already have, and place each quantity on the floors or stretches where it will be built.
[Schedule screen.]
Then the schedule.
Bring it from Excel, MS Project or Primavera, link it to the B O Q, and freeze it as your baseline, the plan you measure against.
[Progress drawer.]
Every day, the site reports progress, with photos.
Nothing is ever overwritten.
A mistake is corrected with a new entry and a reason.
[Measurement book, then a running bill.]
Measurements go into the measurement book, and approved measurements become your running bills to the customer.
If the customer changes the scope, you raise a variation, so the original contract is always kept.
[Period reviews.]
Every month, you set targets, review what fell behind, and close the month with a report for your customer.
[Portfolio, then the 3D view.]
And the dashboards, the maps and the 3D view all show the same numbers, so everyone sees one truth.

**Who does what**

[Users page, roles column.]
Your company admin, usually the director, adds the team and decides who sees which projects.
The project manager sets up the project, approves measurements and bills, and runs the monthly review.
The site engineer records progress and measurements.
Amounts such as rates and margins are shown only to the roles that need them.
And nobody approves their own work.

**How to use this series**

[Series map graphic with the playlists.]
Each video shows one task, from start to finish, on a sample company.
The names and figures in it are made up.
Watch the next video, Sign in and find your way around, first.
Then follow the playlist for your role: director, project manager or site engineer.
Each video ends by pointing to the next one.
Let's begin.

## 6. Role paths

The shortest ordered list for each role to start working on their own.

| Role | Videos | Count | Runtime |
|---|---|---|---|
| Director | 0.1, 1.1, 1.2, 2.1, 2.2, 2.3, 1.3, 1.4, 6.5, 6.6, 7.3, 9.4 | 12 | about 35 minutes |
| Project manager (building) | 0.1, 1.1, 1.3, 1.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 5.1, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3 | 20 | about 56 minutes |
| Site engineer | 0.1, 1.1, 1.4, 5.1, 5.2, 5.3, 5.4, 9.3 | 8 | about 23 minutes |

Add-ons:

- Project manager on roads: 8.1 to 8.4, then 9.6.
- Project manager who plans in MS Project or Primavera: playlist 4 in place of 3.2 to 3.6.
- Quantity surveyor: 0.1, 1.1, 3.3, 3.8, 5.4, 6.1 to 6.5.
- Planner: 0.1, 1.1, 3.5, 3.6, 3.7, 4.5, 7.1.
- Site engineer on roads: 8.3 in place of 5.1.

Publish each path as its own YouTube playlist, so a person can be sent one link.

## 7. Narration rules and pronunciation list

### Voice and tone

- One pinned voice for the whole series, Indian English, calm and friendly.
- Second person and present tense: "Click Save. The update is added to the history."
- One idea per sentence, at most about 15 words.
- Say the action, then the reason, never the reason first at length.
- No jokes, idioms or phrasal verbs that confuse non-native listeners ("kick off", "drill down", "under the hood").
- Never read a toast, an error or a whole label list; say the outcome.
- Every video stands alone: say who it is for and what you need in the first 10 seconds ("You need a B O Q with quantities assigned. See video 3.5.").
- Say "you" for the viewer and "your project", never "the tester", "the admin from step 00" or "the demo".
- Do not promise features that are not built (the flow demo shows CAD upload, item libraries, procurement and daily progress reports that do not exist yet).
- Do not narrate product limits; put the few that matter in the description (section 8).

### Numbers, money, codes, dates and labels

- Numbers: digits in the script, normalised by the lexicon. Up to one decimal place in speech ("12.5" is "twelve point five").
- Indian grouping on screen ("1,24,000"), but speak in lakh and crore: "1,24,000 rupees" is "one lakh twenty-four thousand rupees".
- Money: "₹3.84 Cr" is "three point eight four crore rupees"; "₹2,24,000" is "two lakh twenty-four thousand rupees"; "₹45 L" is "forty-five lakh rupees". Round in speech when the screen shows more detail ("about 1.2 crore").
- Percentages: "percent", never "per cent sign". "Points" means percentage points; say "percentage points" the first time in each video.
- Units: say them in full (see the list below).
- Codes: avoid reading item codes; name the item ("the RCC slab item"). When a code is the point, read it in parts: "item one point one", "variation V-1", "measurement M-1".
- Chainage: "3+850" is "chainage 3 plus 850"; "0+000 to 1+000" is "from kilometre 0 to kilometre 1".
- Dates: day, month, year: "31 January 2027". Relative where the clock is fixed: "last month", "today".
- UI labels: say the label exactly as on screen, without quotes, only when the viewer must find it. Menu paths as words: "the Excel menu, then Import log".
- Colours: always with the meaning: "amber, which means behind plan".
- Role names: "the company admin, usually the director" the first time; "director" after. "Project manager", "site engineer".
- Customer: "customer"; on road videos, "employer, which is what road contracts call the customer" the first time. Never "client" or "tenant".

### Terms to explain at first use in each video

| Term | Spoken explanation |
|---|---|
| B O Q | the bill of quantities: every item of work with its quantity and rate |
| Location | where the work happens: a site, tower, floor, or a stretch of road |
| Assign (allocation) | place part of an item's quantity at a location; the screens call this an allocation |
| Category | the kind of work, such as Structure or Finishes; it decides the stages you report progress by |
| Stage | a step of the work, such as shuttering or slab cast, worth a share of the item |
| Baseline | a frozen copy of the plan you measure against |
| S-curve | the line of planned and achieved progress over time |
| Points | percentage points: 40 percent against 45 percent is 5 points behind |
| Slack | how many working days an activity can slip without delaying the finish |
| Critical | an activity with no slack; any slip delays the project |
| Confirmed | approved B O Q items; they change only through a variation |
| Variation | an approved change to the confirmed B O Q, also called a change order |
| Measurement book | where measured quantities are recorded and checked |
| Running bill | the cumulative bill to the customer, also called an R A bill |
| Certified | what the customer accepts for payment, which can be less than claimed |
| Retention | the share of each bill the customer holds back until later |
| Period | the review cycle, monthly by default |
| Target | what you commit to for the month, from the plan and work carried over |
| Recovery action | what will be done to catch up, by whom and by when; it becomes a task |
| Chainage | distance along the road, in kilometres and metres |
| Layer | one course of the road, such as G S B or W M M |
| Photon | Cognecto's camera AI, which estimates progress from site photos |
| AI observation | what Photon saw; it changes nothing until a person accepts it |

### Pronunciation list for the lexicon

| Written | Spoken |
|---|---|
| Cognecto | as written, no respelling: the voice reads "Cognecto" correctly (decided by the product owner, 16 December 2026) |
| PMIS | as written, in "Cognecto PMIS" (decided by the product owner, 16 December 2026) |
| Photon | FOH-ton |
| BOQ | B O Q |
| RA bill | R A bill |
| WBS | W B S |
| S-curve | S curve |
| RCC | R C C |
| PCC | P C C |
| M25, M30, M10 | M twenty-five, M thirty, M ten |
| Fe500D | F E five hundred D |
| GSB | G S B |
| WMM | W M M |
| DBM | D B M |
| BC (road layer) | B C |
| MDD | M D D |
| APP membrane | A P P membrane |
| LHS, RHS | left side, right side |
| Cum, m³ | cubic metres |
| Sqm, m² | square metres |
| Rmt | running metres |
| mm | millimetres |
| m | metres |
| km | kilometres |
| Nos | numbers |
| Qty | quantity |
| Item No. | item number |
| Rs, ₹ | rupees (after the number) |
| Cr | crore |
| L, Lakh | lakh |
| GST | G S T |
| QS | Q S |
| MS Project | M S Project |
| P6 | P six |
| .mpp, .xer, .xml, .kml | M P P file, X E R file, X M L file, K M L file |
| API | A P I |
| AI | A I |
| PDF | P D F |
| V-001 | V one |
| M-001 | M one |
| x (between numbers) | times |
| 3+850 | chainage 3 plus 850 |
| 1-25% | one to twenty-five percent |
| 5+ pts | five points or more |
| SS+2d | starts 2 working days after it starts |
| > (menu path) | then |

### Words to avoid

| Avoid | Say instead |
|---|---|
| tenant | company |
| client | customer |
| vertical, vertical pack | project type (building or road) |
| leaf item | item (with no sub-items) |
| allocation (alone) | assigned quantity (say "allocation" once, as the screen word) |
| entity, record type, batch, dry run | the list, the import |
| revert | undo (and name the Revert button when clicking it) |
| data gap | something missing, the setup list |
| sensitivity tag, field visibility | amounts this role sees |
| snapshot | frozen figures |
| idempotency, endpoint, payload | (never needed) |
| seed, demo, test, tester | sample company |
| simply, just, obviously, easy | (drop: it shames a viewer who finds it hard) |
| shortcut numbers, ADR, step numbers of the guides | (never) |

## 8. YouTube publishing rules

### Titles and descriptions

- Title: the task in plain words, then the brand: "Import your BOQ from Excel | Cognecto PMIS 3.3".
  Keep the task part under 60 characters so it is not cut on phones.
  Write "BOQ" in titles (people search for it), "B O Q" only in the narration lexicon.
- Description pattern:
  1. Line 1: the promise, "After this video you can ...".
  2. Line 2: who it is for and what to watch first, with links.
  3. Chapters (below).
  4. "Good to know": up to three current limits that a viewer would otherwise hit, refreshed on each re-render (for example, running bills carry no G S T yet).
  5. Links: previous video, next video, the playlist, the role path playlist.
  6. "All company names, people, projects and figures in this video are fictional."
- Tags and category: Education; language English (India); not made for kids.

### Chapters

- The description lists chapters as "00:00 Title", one per line, ascending.
- The first must be 00:00, there must be at least three, and each must be 10 seconds or longer, or YouTube ignores them all.
- The pipeline's mark log gives one chapter per narrated block; the publisher merges any block under 10 seconds into the one before it, and always names the first "00:00 Introduction" or the first task.
- Chapter titles are the chapter names in section 4, under 40 characters, no codes.

### Thumbnails

- 1280 by 720, JPG or PNG, under 2 MB.
- One template: the playlist colour band, the video number, a three to five word title in large type, and one cropped screen detail (not a full screen, which is unreadable on a phone).
- The same font as the product (Inter) and the violet accent of the product theme.
- No faces, no arrows, no clickbait text.

### Captions

- Upload the pipeline's VTT as the English caption track; do not rely on auto captions, which mangle "B O Q" and chainage.
- Captions show the written form ("BOQ", "₹3.84 Cr", "3+850"), not the spoken lexicon form: the caption file needs its own text, not the normalised text sent to the voice.
- Lines of at most 42 characters, two lines at most, in step with the voice.

### End screens and cards

- Every video ends on the 20 second end card of [video-branding.md](video-branding.md) section 6; YouTube end screens need the last 5 to 20 seconds and a video of at least 25 seconds.
- End screen elements: the next video from section 4, the series playlist and Subscribe, set by hand in YouTube Studio from the publisher's checklist `out/videos/end-screens.md`; the API cannot set them.
- Every description links the next video and the playlist once they are up, so the next step is clickable even before the end screen is set.
- Info cards: at the point a term is first used, a card to the video that explains it (for example, "baseline" in 5.1 links to 3.7).

### What must never appear on screen

- Real customer names, files or figures: `docs/samples/*` (Mantri Flora, Sylvan, SR Concorde, `project.mpp`), real project names, real employees.
- Real public bodies or roads as parties: "KRDCL" in the road variation's customer reference, "SH-17" if it is kept as a real highway.
- Phone numbers, real or made up: mask them on the Users page, the sign-in code step and anywhere a person is shown, or inject a CSS rule in recording mode.
- Email addresses with `.demo` or a real domain: use `name@navkarinfra.example` style addresses, or mask the column.
- One-time codes and the code box "No SMS is sent here. Your code is ...".
- API keys: video 10.1 shows a key that is revoked in the same take and the key text blurred.
- Development and tester UI: the "Demo users:" row (only in a dev build, so record on a production build), the "Simulate Photon" button (demo tenants only), "?" guide buttons and the Help menu (test companies only), browser developer tools, the Vite overlay, toasts from failed background requests.
- Internal names and values: "photon-sample", "demo-1", "Other Construction Co", file names like `sample-building-boq.xlsx` (rename the recording copies to a customer-looking name such as `Skyline Tower BOQ Rev 2.xlsx`), `localhost` addresses (video 9.4 copies the address; record on a host that looks like the product's real address, or show the link only as "copied").
- Dates that give away the recording day in an odd way: fix the clock to a sensible working day.

### Seed data check for a public video

| Item | Where | Risk | Recommendation |
|---|---|---|---|
| Tenant flagged `demo: true` | `seed/index.ts:33` | "Simulate Photon" button, sign-in code on screen | A recording option that seeds with `demo: false`, and sign-in off camera |
| Emails `admin@navkar.demo` and the like | `seed/users.ts:22-28` | Fake-looking, shown on Users and in mentions | `anita.rao@navkarinfra.example` style in recording mode |
| Phones `+919000000001` to `05` | `seed/users.ts` | May be a real person's number | Mask on screen |
| Model "photon-sample", version "demo-1" | `seed/history.ts:265`, `observations/sample.ts:70` | Shown in the AI review queue | "Photon site camera", version "2.3" in recording mode |
| "KRDCL/SH17/SI-007" | `seed/variations.ts` | Real public body's initials, and a different customer name | "DEPL/SH17/SI-007" (matches Deccan Expressways) |
| "SH-17 Widening, km 0 to 24" and its alignment | `seed/road.ts`, `sh17-alignment.json` | A real Karnataka highway, real coordinates | Rename to an invented highway ("SH-117"), or confirm it is acceptable |
| Company names: Navkar Infra Builders, Skyline Developers Pvt Ltd, Deccan Expressways Pvt Ltd, Shree Ready Mix Concrete, Kaveri Earthmovers | `seed/index.ts:62-66` | Possibly real registered companies | Check the company registry, or rename, plus the fictional line in every description |
| "Bangalore" | `seed/building.ts:37`, `seed/index.ts:98` | Old spelling; the city is Bengaluru | "Bengaluru" |
| Second tenant "Other Construction Co", "Other Co Warehouse" | `seed/index.ts:121-128` | Not visible to Navkar users | None; keep it out of any picker |
| People: Anita Rao, Vikram Shetty, Ravi Kumar, Meera Iyer, Kavya Nair, Suresh Naik, Mahesh Gowda | seed | Common names, fine | Keep, with the fictional line |
| Comment and task texts ("7-day cube results", "walk the 4th floor on Friday") | `seed/collaboration.ts` | Realistic and professional | Keep |
| Sample file titles and people (Whitefield, SH-17, the seed's names) | `docs/guides/files` | A real place and a real highway on screen in the import wizard | Done: the generators (`sample-boq.ts`, `sample-schedule.ts`) write "Neelvana Residency, Tower 1" and "Hosakere Bypass" and the sample company's people; files are still renamed for recording |

## 9. Gaps

### Product areas that need a video and have no guide

Each needs a short guide (or at least a checked list of screen texts) before its script is written, so the narration is read from the product, not from memory.

| Area | Route | Video | Notes |
|---|---|---|---|
| Portfolio with live data | `/` | 1.2 | Widgets: map, projects with plan marker, money position, needs attention, approvals waiting, cash flow vs budget, cost overrun risk, my tasks. Demo script section 1 is the best source. |
| Project Overview | `/projects/$projectId` | 1.3 | Status, projected finish, S-curve with targets, milestones, hindrances, floors by tower, site or road map with AI observations, cash flow card, setup card. |
| Roles editor | `/settings/roles`, `/settings/roles/$roleKey` | 2.2 | Module actions, "Amounts it sees", new role. Demo script 5b. |
| Approval workflows | `/settings/approvals` | 2.3 | Steps, approver by role or person, step from an amount. Also the approval page itself, including "Ask for changes" and "Reject", which no guide walks. |
| Company settings, General | `/settings` | 2.4 | Thresholds, period review, running bills, imports (date order), notifications, cost loading, working calendar and holidays. |
| Home screens | `/settings/home` | 2.4 | Reorder and hide widgets, "Use the default". |
| Parties and their Excel import | `/settings/parties`, `/settings/parties/imports` | 2.4 | Read-only list plus import. |
| Project settings | `/projects/$projectId/settings` | 3.9 | Overrides of company settings, curve per category, customer card. |
| Cash forecast and cash flow | `/projects/$projectId/cash-forecast` | 6.6 | Forecast lines, basis, payment terms moving dates. Demo script 5a. |
| Item position | `/projects/$projectId/item-position` | 6.1 | Only touched in steps 11 and 13; columns need explaining. |
| Tasks page | `/tasks` | 1.4 | Filters: mine and everyone's, open or done, overdue, by project. |
| BOQ grid editing | `/projects/$projectId/boq` | none yet | Edit a cell, add an item or sub-item, delete a draft, Excel export. Candidate for a video 3.3b. |
| Excel import of locations and allocations | locations, BOQ | none yet | Mentioned only as shortcuts in the guides. |
| Revised baseline and cost loading curves | schedule, project settings | none yet | Demo script section 3. Candidate for 3.7b. |
| Using the product on a phone | site pages | none yet | Site engineers work on phones; no guide or video shows a phone-width screen. |

### Open questions for the product owner

1. What is the product's public name, and how is "Cognecto" pronounced?
2. How should we present Photon: a separate Cognecto product customers buy, or part of this one? Can the videos show it to customers who do not have cameras?
3. How does a new customer get its company account, given there is no sign-up screen? The introduction and video 1.1 need one honest sentence about it.
4. Do we rename the seed's company, customer and road names to clearly invented ones (finding 3), or check them and rely on the fictional line?
5. Can we have synthetic MS Project, Primavera and contract BOQ files made for playlist 4, since the real ones can never be shown?
6. Do we agree to a recording mode for the seed: demo tools off, `.example` emails, masked phones, a real-looking AI model name?
7. Which current limits, if any, may the videos mention (for example no G S T on running bills, notifications not on WhatsApp, stage lists fixed)? The proposal is: only in the description's "Good to know".
8. Which public address should appear when a video shows a link (video 9.4)?
9. Voice: female or male, and do you want to hear two candidates before we pin one?
10. Branding for the channel: channel name, a short logo sting at the start and end, background music or none.
11. Should the site engineer videos (playlist 5) be recorded at phone width, since that is how site staff will use them?
12. Release plan: all 48 at once, or the core 27 first (section 4)?
13. Videos 9.5 and 9.6 depend on steps 34 to 36, which are not hand-tested; can someone run them first?
    Update 17 December 2026: steps 34 to 36 were run by script on the video stack and work as the guides say; their "What you should see" now lists what the run showed, still to be checked by hand.
14. Should comments be open on the YouTube videos, and who answers them?

### Decisions by the product owner (16 December 2026)

1. The public name is "Cognecto PMIS".
2. The seed's company, customer and road names are renamed to clearly invented ones.
3. Demo tools are kept out of every public video (see the recording mode in question 6).
4. Synthetic MS Project, Primavera and contract BOQ files are made for playlist 4; real customer files are never shown.
5. The voice is female (`en-IN-Chirp3-HD-Kore`, as in the pilot).
6. Branding is proposed in `docs/video-branding.md`; the product owner supplies the logo, and the videos go to the existing Cognecto YouTube channel.
7. Site engineer videos (playlist 5) are recorded at phone width.
8. All 48 videos are released together.
   Updated 16 December 2026: they are uploaded private, about 4 a day, and the product owner makes them public by hand in YouTube Studio (ADR 0031).
9. A new customer gets an account by contacting the Cognecto team at info@cognecto.com (www.cognecto.com); the introduction, video 1.1, every end card and every description say so.
10. Comments are open, and the Cognecto team answers them.
