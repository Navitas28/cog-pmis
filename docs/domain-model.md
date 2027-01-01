# Cognecto PMIS - Domain Model and Glossary

Status: draft v0.3, 2026-12-11.
Scope of this document: the core concepts, their relationships and the rules between them.
It does not prescribe UI, technology stack or code.
Reference product studied: RDash.

## Contents

1. [Product context](#1-product-context)
2. [Design principles](#2-design-principles)
3. [Glossary](#3-glossary)
4. [Tenancy and identity](#4-tenancy-and-identity)
5. [Access control](#5-access-control)
6. [Parties](#6-parties)
7. [Portfolio and projects](#7-portfolio-and-projects)
8. [Location model](#8-location-model)
9. [Vertical packs](#9-vertical-packs)
10. [Contracts and BOQ](#10-contracts-and-boq)
11. [Schedule](#11-schedule)
12. [Progress model](#12-progress-model)
13. [Measurement and billing](#13-measurement-and-billing)
14. [Procurement and inventory](#14-procurement-and-inventory)
15. [Quality](#15-quality)
16. [Documents and drawings](#16-documents-and-drawings)
17. [Collaboration and workflow](#17-collaboration-and-workflow)
18. [Spatial viewer](#18-spatial-viewer)
19. [Dashboards and home screens](#19-dashboards-and-home-screens)
20. [Metadata framework: Excel and grid editor](#20-metadata-framework-excel-and-grid-editor)
21. [Integration layer](#21-integration-layer)
22. [Photon observation contract](#22-photon-observation-contract)
23. [Audit and history](#23-audit-and-history)
24. [Out of scope for v1](#24-out-of-scope-for-v1)
25. [Open questions](#25-open-questions)

---

## 1. Product context

- Primary users: contractors executing physical infrastructure projects.
- Market: mostly private sector.
- First verticals: buildings and roads.
  Bridges, water, mines and forests follow through configuration, not new core code.
- Target scale: 100 active projects, 10,000 users.
- Web application first.
  Offline mobile comes later, but site-entry pages must work in a phone browser.
- Cognecto differentiators: GIS, CAD/BIM visualisation and AI vision results from Photon.
- O&M (operations and maintenance) is a later add-on module.
  The asset register in this model prepares for it.

## 2. Design principles

1. **One generic core, vertical behaviour through configuration.**
   No core code may contain words like "tower", "floor" or "chainage".
   Those come from vertical packs.
2. **Every number has a source.**
   Each quantity or percentage records whether it came from a person, a measurement, an import or AI, and who or what produced it.
3. **AI informs, people decide.**
   AI results are stored as observations.
   They never overwrite reported or measured values without a human accepting them.
4. **Cost, progress and money link to a BOQ item at a location.**
   This keeps the RDash strength (line-item traceability) and adds the "where".
   Progress entries, measurements, bill lines, work order lines and variations all reference an allocation or a BOQ item, so scope, work and money reconcile line by line (see [section 13.3](#133-item-position)).
   Costs that belong to no BOQ item use a cost code instead, so they are never hidden inside item margins.
5. **The core never knows about external systems.**
   Integrations live in adapters that use only the public API, the same API the web application uses.
6. **Metadata drives bulk data.**
   Excel import, Excel export and the grid editor are generated from one entity definition, not built per screen.
7. **Nothing is deleted silently.**
   Every change is audited.
   Business records are cancelled or superseded, not hard-deleted.
   The one exception is a whole project, which an admin may delete for good (section 7, ADR 0049).
8. **Fixed internal keys, configurable display labels.**
   Code, database, API and audit use fixed keys (for example `customer`, `site`, `sub_item`).
   What users see is a label resolved per vertical, tenant and project (see [section 9.1](#91-terminology-labels)).

## 3. Glossary

Each term has one meaning in code, API and data, identified by a fixed internal key.
The names below are the default English labels; vertical packs, tenants and projects can show different labels for the same key.

| Term | Meaning |
|---|---|
| Tenant | A client organisation that buys the product. The top-level data boundary. |
| Project navigation group | A header in the sidebar that groups a project's screens by stage of work: Plan (locations, 3D view, BOQ, variations, schedule), Execution (progress, AI observations, measurement book) and Commercial (running bills, item position, cash forecast). Overview stays above the groups; period reviews and project settings stay below. A group with no screen the role can use is not shown. Labels: `nav_plan`, `nav_execution`, `nav_commercial`. |
| Project settings | The settings screen of one project, labelled `project_settings` so it reads apart from company settings. |
| Setting | A configurable value such as a threshold, the review period or the variance reason list. Each has a built-in default that a tenant can override, and a project can override the tenant (ADR 0010). |
| Date order | How an import reads a date written as text with numbers only (03/04/2026): day first or month first. A setting (`scheduleDateOrder`), used by every import of a project. |
| Demo tenant | A tenant flagged for demonstrations. Only demo tenants get demo tools such as the Photon simulator, and their sign-in codes are shown on the login screen instead of sent by SMS; the flag is set by the seed or by hand in the database, never through the API. |
| Identity | A person's login: a phone that receives one-time codes, an email, and for tenant admins a password (ADR 0016). |
| Membership | The link between an identity and one tenant, with roles. |
| Role | Tenant data that says what its members may do: module actions and field visibility, plus whether they see every project without being added to it. Each membership has one role. Every tenant starts with three system roles (admin, project manager, site engineer); admins edit them and add their own (ADR 0019). |
| System role | One of the three roles every tenant gets, with a fixed key. Its permissions can be edited (except the admin role's, which always has every permission), but it cannot be deleted. |
| Module | An area of the product that permissions are given on, such as the BOQ, variations or running bills. Each module offers some of the seven actions. |
| Module action | One of view, create, edit, delete, approve, reject and export on one module. A role either has it or not; the API checks it on every request. |
| Sensitivity tag | A tag on fields that hold sensitive money: contract rates and amounts, budget and cost, or margin. A role sees a tagged field only when it has the tag (field visibility). |
| Field visibility | The sensitivity tags a role has. Fields with any other tag are left out (null) in every API response, Excel export and report for its members, so screens follow automatically. |
| Entity definition | The metadata of one bulk-editable entity (BOQ item, allocation, activity, location node, party): its fields with label, type, unit, allowed values, validation, source, formula and sensitivity tag, and its business key. Drives Excel export, import templates, row validation and field visibility (ADR 0021). |
| Business key | The fields that identify a row of an entity within its project or tenant, such as an item code or a WBS code, so a re-import updates the row instead of adding a copy. |
| Import template | An empty Excel sheet generated from an entity definition: the columns a role may fill, with a guidance row and drop-downs of allowed values. |
| Import batch | One file imported into one entity: the file as uploaded, its column mapping, what each row did (create, update, skip or error) with the values before for updates, the records it removed, and its status. Listed in the import log; a batch can be reverted as a whole while its records are not used downstream (domain model 20.2). |
| Override (import) | Importing over existing records by removing all of them and adding the file's (ADR 0047). Schedules only, so far. |
| Rebase (import) | Importing over existing records by settling each difference: missing in the file (keep or remove), changed (the file's values or the old ones), new (add or leave out) (ADR 0047). |
| Derived batch | An import batch whose file the system builds itself instead of a person uploading it: named tables of cells with a preset column mapping, run through the same dry run, commit and revert. A project import makes one per entity (domain model 20.2). |
| Import mapping | Which column of a file fills which field of an entity. Each person's last mapping per entity is saved and suggested for their next file. |
| Import adapter | The part of an entity's module that the import engine calls to load, check, write and revert its records, and to say what uses them downstream (ADR 0021). |
| Schedule document | One schedule file read into our own neutral form, whatever tool wrote it (MS Project, Primavera P6): its projects, WBS, activities, links, calendars, codes, user-defined fields and baselines, with durations and lags in hours. What every schedule import and project import reads (ADR 0025). |
| Project import | Creating a whole project from one schedule file: the project, its location tree, draft BOQ items, activities with their links, the calendar and baseline 1, written as ordinary import batches and reverted as one (ADR 0026). |
| Archived project | A project kept only for the record, after its project import was reverted: out of the project list, the portfolio and its counts, read only, its code reserved. |
| BOQ pairing | The step of a BOQ import that pairs rows of the file with draft BOQ items whose codes differ (after a project import the drafts carry the schedule's outline numbers): by code, then proposed by name similarity with a score and its reasons, confirmed or changed by a person. A paired draft keeps its code and name and takes the row's unit, quantity and rate (domain model 20.5). |
| Outline role | What one level or branch of a schedule's outline stands for in a project import: BOQ group, BOQ item, sub-item, location, or activity only. Proposed from the file and the vertical pack, changed by the user. Every task still becomes an activity. |
| One-time code (OTP) | A six-digit code sent by SMS to sign in with a phone. Works for five minutes and only once; five wrong codes lock it, and ten wrong codes for one phone in a day lock the phone (ADR 0016). |
| Login failure | One wrong one-time code or wrong password, kept for a day with the phone or email and the client address. Lockouts count login failures in rolling windows; a successful sign-in clears none (ADR 0016). |
| OTP challenge | One request for a one-time code for one phone number: the code's hash, expiry, wrong attempts and when it was used. Rate limits count challenges. |
| SMS adapter | The component that delivers one-time codes through an SMS provider (MSG91 in India), chosen with `SMS_PROVIDER`. Holds no rules; a development adapter, only when chosen explicitly, shows the code instead of sending it. |
| Test company | A company marked for internal testers, never a customer (ADR 0028). Every user in it sees the Help module: the tester guides, the sample files and the test checklist. Only the command line sets the mark. |
| Help video | A short narrated video for customers that shows one task from start to finish, numbered "playlist.video" (3.3). Generated from code: a script performs the steps on an invented sample company while a synthetic voice reads customer-worded narration, separate from the tester guides. Listed in `docs/guides/videos.json` and hosted on the Cognecto YouTube channel (ADR 0031). |
| Test checklist | Each tester's state of every walkthrough step in a test company: not started, passed, failed or blocked, with a note saying what failed or blocked it. Keyed by the step's permanent id (ADR 0029); the company's admins see every tester's progress. |
| Party | Any organisation a tenant deals with: its own company, its customers, vendors, subcontractors, consultants. |
| GST details pending | The state of a party whose GSTIN the lookup has not answered when the import is saved. A background job fetches the details after the import (pending, then done or failed). A pending or failed vendor stays selectable for orders, labelled "GST not checked yet" (ADR 0035). |
| GSTIN | The 15-character GST registration number. Held in a party's GSTIN field, once per tenant; two digits of state code, the holder's PAN, an entity number, "Z" and a check character (ADR 0035). |
| Customer | The party that pays the tenant for a project (for example Brigade). Called "client" in RDash; we use "customer" to avoid a clash with "tenant client". |
| Portfolio group | A node in an optional tree used only to group projects for reporting (for example Bangalore > Whitefield). |
| Project | One delivery commitment to one customer, with its own team, location tree, contracts and schedule. |
| Location node | A node in the project's physical breakdown (for example Building 1 > Tower 1 > Floor 3). |
| Node type | The kind of a location node, defined by a vertical pack (for example Tower, Floor, Stretch, Layer). |
| Linear range | A from/to chainage range on an alignment, with a side, carried by linear location nodes and progress entries. |
| Alignment | The reference line of a linear asset (road centreline) along which chainage is measured. |
| Site boundary | The outline of a project's site on the map, or a single point (usually the main gate) when the outline is not known. |
| Chainage | Distance along an alignment, written as km+m (12+350 = 12.350 km). |
| Lane | One side of a road's carriageway (left or right) along which coverage is drawn. Work recorded on both sides counts on both lanes. |
| 3D space | A project's full-screen 3D view of its location tree: buildings as stacked floors, roads as a layered corridor on terrain, coloured by progress and replayed over time. A view only: clicking a shape selects its location node, and no business rule lives in the viewer (ADR 0027). |
| Node shape | The shape of one location node in the 3D space: a footprint polygon (none means the parent's), a base elevation and a height, in metres. Its source says where it came from: `generated` from the setup questions, `dxf` from a 2D CAD plan or `ifc` from a BIM model. Regenerating from the questions never touches `dxf` or `ifc` shapes. |
| Cross-section template | The shape of a road across its alignment, one per alignment: carriageway, median and shoulder widths, and the thickness of each pavement layer (thicknesses default from the vertical pack). The 3D space sweeps it along the alignment to draw the corridor. |
| Carriageway | The paved part of a road that carries traffic, one per side (LHS and RHS) either side of the median; its width in a cross-section template is per side. |
| Median | The strip between the two carriageways of a divided road. Drawn as a neutral strip in the 3D space; it carries no coverage. |
| Shoulder | The strip outside each carriageway, at the edge of the road. |
| Footprint | The outline of a building column (a tower) on the ground, drawn on the map; its levels stack on it. |
| Section cut | The layer stack across a road at one chainage, as a pavement section drawing with each layer's status on each lane at the frame date. |
| Work status | How far the work of a location or a road layer is, in words: not started, in progress or done; and against the plan, on plan or behind plan. |
| Model timeline | The 3D space's replay of progress: one frame at each month end from the first planned or recorded date to the later of today and the planned finish, plus today. Each frame holds achieved and planned progress per location node, and covered and planned chainage ranges per road layer and lane, counting only progress entries with a work date up to the frame. A road allocation's planned stretch at a frame runs from its from-chainage over its planned share (planned value by then over allocated value), on each lane of its side. |
| Vertical pack | A versioned configuration bundle for one vertical: node types, item categories, stage lists, checklists, units, KPIs, templates. |
| Item category | The kind of work a BOQ item is, from a fixed list of its project's vertical pack (for buildings: structure, masonry, finishes). Picks the stage list its progress is recorded by; an item without one uses the default stage list (9.2). |
| Stage list | The ordered stages progress on an item is recorded by, each with a weight: the share of the item's work it stands for. The weights of a list add up to 100%. One per item category, plus the default list (9.2). |
| Contract | A priced agreement. Upstream with the customer (revenue) or downstream with a vendor or subcontractor (cost). |
| BOQ item | A priced line of work on a contract, with unit, quantity and rate. |
| Allocation | A BOQ item assigned to a location node (and optionally a linear range) with a quantity. The unit of progress tracking. |
| Budget | The tenant's internal cost estimate per BOQ item: budget quantity and budget rate. |
| Variation | An approved change to a confirmed contract's scope: new items, quantity changes or rate changes, with reason and customer reference. Called "change order" or "VO" in some contracts. |
| Variation line | One change on a variation: a quantity change on an item (+ or -), a rate change with an effective date, a new non-tendered item, or the cancellation of an item. Keeps the proposed and the approved values. |
| Original quantity and rate | What a BOQ item was confirmed at. Never changed afterwards (ADR 0012). |
| Current quantity and rate | Original plus approved variation lines. Pending lines never change them. |
| Ahead of approval | Allocated or reported quantity beyond an item's current quantity, placed on lines of a variation that is not approved yet. Allowed, flagged in the item position view, and never billed until the variation is approved. |
| Contract value | Original: confirmed items at their original values. Revised: original plus approved variations. Pending and rejected variations are reported beside them. |
| BOQ revision | A record of one BOQ import batch: its number, mode (update or variation), file and counts, linked to the batch. Older revisions may show the retired replace mode. |
| Payment terms | Contract terms that turn a certified or invoiced amount into a cash date: certification days, credit days, retention, retention release, advance recovery. |
| Certification days | Days a customer is expected to take from a claim to its certificate. A payment term, used by the cash forecast for bills not certified yet. |
| Cash forecast | When money still to come in and go out is expected, line by line, from the payment terms of each bill and the projected dates of the work left (ADR 0015). |
| Forecast basis | What a cash forecast line rests on: certified (a certified bill), billed (a bill sent to the customer), measured not billed (approved measurements not on a bill yet) or planned (work reported but not measured, or still to do). |
| Cost code | A tenant-defined code for cost that belongs to no single BOQ item (site staff, overheads, equipment hire, materials consumed across items). |
| Commitment | Cost the tenant has agreed to pay but not yet been invoiced for: open order value. |
| Cost position | Per BOQ item or cost code: budget, committed, actual, estimate to complete and estimate at completion. |
| Item position | A derived view per allocation and BOQ item that lines up scope, progress and money values side by side. Not stored. |
| Sub-item | A child BOQ item; items form a tree and only leaf items carry quantity and rate. |
| Rate analysis | Internal breakdown of one unit's cost into material, labour and equipment. Never billed. |
| Cost loading | Spreading each activity's BOQ value over its planned dates to get planned value per period. |
| Cost loading curve | The shape cost loading follows over an activity's dates: linear, front-loaded, back-loaded or S-shaped. Set per activity or per BOQ item category (a setting); frozen with each baseline. |
| Link weight | The relative weight of one activity's link to an allocation. An allocation linked to several activities is split between them by weight; equal weights split it evenly. |
| Coverage | The done length of linear work for one allocation: reported chainage ranges merged per side, so a stretch reported twice counts once, minus the stretches removed by range corrections. |
| Range correction | A progress entry that removes coverage over a chainage range, side and layer, with a reason. Its quantity is the share of the allocation the removed length represents, as a negative number. |
| Activity | A schedule task with dates, duration, dependencies and an owner. |
| Activity ID | The short code a person gives an activity in Primavera P6 (for example A1010), separate from its WBS. Unique in its project, and what P6 activities and their links are matched by on import; many P6 activities share one WBS code. |
| Activity code | A named classification in P6 with a fixed list of values (for example Tower: A to E, or Trade), assigned to activities. Kept with each imported activity, and a hint for outline roles. |
| UDF | User-defined field: a typed field a P6 or MS Project user added to activities (text, number, date, cost, flag). Its values are kept with each imported activity, owned by the file. |
| Pending linked work | The locations and BOQ items an activity is meant to be linked to that have no allocation yet, for example after a project import before quantities are entered. The activity links to them by itself as soon as the allocation exists. |
| Schedule from the BOQ | A schedule built from the BOQ instead of a file: items become activities, groups their summaries, on tentative dates. Only while the project has no activities (ADR 0050). |
| Tentative dates | The overall start and end a person gives when building a schedule from the BOQ, taken by every item unless changed. Not a plan yet: the schedule page says so until a baseline is frozen or a schedule is imported. |
| Baseline | A frozen copy of the schedule used to compute planned progress. |
| Working calendar | The working weekdays and holidays a schedule is calculated on. Durations, lags and slack count its working days. A tenant setting; each project picks one (ADR 0014). |
| Site day | Today as people at the site see it: the date in the project's timezone. Every "today" of a project is the site day: the date figures are shown as at, planned progress, and the latest date allowed for work, measurements, bills and receipts. Never the server's UTC date, which in India is a day behind from midnight to 05:30. |
| Projected dates | The start and finish an activity is expected to have, calculated from its dependencies, the progress recorded so far and today's date. Actual dates replace them once work starts and finishes. |
| Projected finish | The date the project is expected to finish: the latest projected finish of its activities. Shown first wherever a finish date is shown. |
| Planned finish | The end date entered on the project, the finish it was planned and agreed for. Shown beside the projected finish, and used in its place when the project has no schedule. |
| Slack | How many working days an activity can slip without moving the projected finish of the project. Also called total float. |
| Driving predecessor | The predecessor whose link sets an activity's projected dates later than its own plan and the data date; the schedule shows it as "Pushed by" on late work. |
| Critical path | The activities with no slack: any slip in them moves the projected finish of the project. |
| Delay | Calendar days an activity's (or the project's) projected finish is after its baseline finish. |
| Period | A weekly or monthly review cycle with a fixed close day. |
| Close day | The day a period ends: a weekday for weekly periods; a day of the month, the last day, or the last given weekday (for example the last Friday) for monthly periods. |
| Target | The realistic goal for one period, set from the plan and carried-over work, and adjusted by the project manager. |
| Carried-over work | Work the baseline planned before a period started that was not done by its start, never more than the work left. It is proposed in the period's target and reviewed in it, so a missed plan never drops out of sight. |
| Unplanned work | Work done in a period against a target of zero: nothing planned, carried over or targeted for it. Shown as ahead of its zero target, never as behind. |
| Period snapshot | Frozen plan, target, achieved, measured and variance values per allocation at period close. Never edited. |
| Activity snapshot | Frozen per activity at period close: planned, actual and projected dates, delay, and the share planned, done and measured by the period's last day. Never edited. |
| Period report | A PDF of one closed period, generated from its snapshots, so it gives the same figures every time. The internal version shows rates, amounts, budget cost and margin; the customer version has quantities, dates and percentages only. |
| Variance reason | Why an item fell behind its target in a period, from a configured list (hindrance, material, labour, design, customer). A reason that is no longer offered is retired, not removed, once a review uses it. |
| Recovery action | What the project manager will do to recover a shortfall. Each one becomes a task with an owner and due date. |
| Hindrance | Work held up by something outside the team's control. For now, an item behind target reviewed with the built-in hindrance variance reason; its recovery action is the hindrance to clear (shortcut 84). |
| Milestone | A point in the schedule worth watching, such as foundations complete or handover. For now, an activity that starts and finishes on one day with no linked work (shortcut 83). |
| Cost overrun | Cost incurred to date, before tax (approved vendor invoices less credit notes plus approved or paid expenses, or payments where they are more) minus the budget cost of the work done (done quantity, up to the allocated quantity, at the budget rate). |
| Widget | One block of a home screen, from a fixed catalogue per screen. A widget showing sensitive money names the tag a role needs to see it (ADR 0023). |
| Home layout | A company setting: the order of each home screen's widgets and which are hidden (ADR 0023). |
| Task | A piece of work for one person, with a due date and status (open, done or cancelled), linked back to the entity and location it is about. Any comment can become one. The assignee is notified when it becomes theirs and reminded once a day while it is overdue (ADR 0022). |
| Managed task | A task made by a feature (an approval step, a recovery action, a snag) that the feature keeps in step and closes; it never changes by hand. Cancelled when the feature no longer needs it (ADR 0034). |
| Placed plan | One version of a drawing put on levels of one column of the building, with the drawing's unit, an optional clip box, and scaled and turned by two reference points, so the plan is drawn on those levels in the 3D view (ADR 0039). |
| Reference point | A named spot on a building column, in metres from the project origin, that every plan of that column is lined up by (ADR 0039). |
| Build from a drawing | Making the 3D model from one sheet: a box round each building, its traced outline, its stacked levels and the sheet placed on them (ADR 0042). |
| Sheet alignment | The shift between two sheets of one set, found from the labels they share, so that the second is placed without picking points again (ADR 0042). |
| Comment | A note on one record of a project, such as a BOQ item or a running bill, readable by everyone who can open that record. |
| Mention | Naming a person in a comment, which notifies them. Only people who can open the record can be mentioned. |
| Notification | Something a person is told: a mention, a task given to them, or a reminder of an overdue task. Every notification shows in the app; each kind also goes by email unless the setting or the person's own choice says otherwise. |
| Reminder | A notification that an open task is past its due date, sent once a day in the project's timezone until the task closes. |
| Project status | On track, delayed or critical, from how far achieved progress trails planned progress to date. Planned progress is weighted by value, so a project without it has one of two states instead: no value yet, or no plan. |
| No value yet | The project status of a project that has a plan (an active baseline with dated activities) but no value to weigh progress by. Its reason names the first missing step, in this order: no BOQ item has both a quantity and a rate; no allocation carries value; the active baseline was frozen with no planned value. A project created from a schedule file starts this way. Its planned progress shows "-" with the step and a pointer to project setup; it never reads on track off a baseline without value. |
| No plan | The project status of a project with no active baseline that has dated activities. |
| Data gap | Missing data in one project that makes some figures incomplete or some actions harmful, such as BOQ items with no rate. Always worked out from the live data, never stored; shown on every screen it affects. A blocking gap stops the actions it names; a warning gap stops nothing (ADR 0026). |
| Gap rule | The definition of one kind of data gap: what counts as missing, its severity (blocking or warning), the areas of the product it affects, the actions it blocks and where it is fixed. A rule may not apply to a project yet (a baseline's value while nothing carries value); it is then neither open nor passed. |
| Progress entry | One recorded change in progress for an allocation or activity, with its source. |
| Media | A stored file, usually a photo, with when and where it was taken (from its EXIF data) and a thumbnail and preview. Evidence, so the original is never altered. |
| Media link | Attaches one media file to a record (a progress entry, later a measurement, NCR or snag). One photo can be evidence for several records. |
| Observation | An AI result received from Photon or another vision source, of an allocation, an activity or both. Not progress until accepted. |
| Range observation | An observation of linear work whose estimated percent is of its chainage range: 100 says the stretch is done, 0 that it is not. Accepting it adds or removes coverage over the range. Not an AI estimate of the whole allocation. |
| Frame position | The GPS position (latitude, longitude, accuracy) where the camera frame behind an observation was taken. Places the observation on maps. |
| AI estimate | Per allocation, the estimated percent of its latest observation (other than a range observation) that is shown (confidence at or above the project threshold) or accepted, until the site records work dated after its capture day. Compared with reported progress only over work that has one. |
| Site team | The people on site who record progress; what they record is reported progress. Label key `site_team`, short form "Site" (as in "Site 31.5 pts below AI"). |
| Review queue | Observations waiting for a person to accept or reject them: shown ones and low-confidence ones. |
| Measurement | A verified quantity recorded in the measurement book, with dimensions. |
| Order stage | The buy side of a project: purchase requests, vendor proposals, vendor orders, vendor invoices, vendor payments, other expenses, vendor scope and the vendor progress report. One screen with a tab for each (ADR 0032). |
| Purchase request | What site needs, raised before anything is ordered: lines naming a BOQ item or a cost code with a quantity. Approved inside the company. Orders placed against it are capped at the approved quantity, line by line. |
| Vendor proposal | An offer a vendor sent for supply or work, recorded by staff and approved inside the company. It is a single offer. There is no bidding, invitation or comparison (ADR 0032). |
| Vendor order | An order (purchase order or work order) placed with a vendor, on the vendor's downstream contract of the project. Approved, then sent; invoices and payments are made against it. |
| Vendor invoice | An invoice or credit note the vendor issued against a sent order, recorded by staff. A vendor's bill number is recorded once across the company's projects, per kind (invoice or credit note); a cancelled or rejected record frees it. Billed quantity never exceeds the ordered quantity, and billing beyond what was received or executed is flagged (three-way match). |
| Credit note | A document from the vendor that takes back billed quantity on an order. Once approved it reduces what can be paid on the order's invoices, oldest invoice first, and money going out is checked against it again. |
| Three-way match | The check of a vendor invoice line against the order (what was ordered) and the received or executed quantity (what arrived or was done). Billing beyond what was received or executed is flagged `short` for the approver, not refused. |
| Vendor payment | A request to pay part or all of an approved vendor invoice. Approved, then entered with the date and reference once paid; the entry is the money going out in the cash records. |
| Expense | A cost with no vendor order behind it (site expenses, travel, small purchases): recorded, approved, then entered as paid. |
| Expense category | What kind of cost an expense is, from a list set for the company and changeable for each project. "Other" is always offered, last and under that name, and asks for a name of its own, which stays on that expense only. A category an expense uses is retired, not removed. |
| Vendor scope | Per vendor, the BOQ items they are ordered for, with ordered quantity and amount against the item's budget. |
| Client billing | The sell side around running bills: the invoice and payments on each running bill's page, and optional proposals for the client and client orders (ADR 0032). |
| Client proposal | A priced offer of BOQ items to the customer, approved inside the company, sent, then accepted or declined by the customer. Staff record what the customer decided; the customer does not sign in. |
| Client order | The order the customer placed, recorded on the project's customer contract. Invoices count against its value. |
| Client payment | Money received from the customer against a client invoice, recorded by staff. It settles the running bill first and the tax after. |
| Customer, client | One concept: the party the project's contract is with. The party and the screens say customer; the keys and labels of its documents begin with `client_` (client invoice, client payment). Both words come from labels, never from code. |
| Client invoice | The tax invoice raised for one certified running bill: taxable value is what the bill certified this time, with tax added. The bill stays the claim; the invoice is what the customer pays against. |
| Running bill (RA bill) | A periodic, cumulative bill to the customer, built from measurements. Each line holds claimed and certified quantities. |
| Claimed quantity | The quantity the tenant asks the customer to pay for on a running bill line. |
| Certified quantity | The quantity the customer accepts for payment on a running bill line. May be lower than claimed, with a reason. |
| Certification reason | Why the customer certified less than claimed on a running bill line, from a configured list (not jointly measured, quality issue or rework, exceeds approved quantity, rate under dispute, documents pending, other). A tenant setting; "Other" needs a comment. |
| Up-to-previous, this bill, up-to-date | The three columns of a cumulative bill. Up-to-previous is what the previous bill certified; up-to-date is the cumulative quantity and amount of this bill; this bill is up-to-date minus up-to-previous, so uncertified quantity is claimed again on the next bill. |
| Retention | The share of each bill's amount the customer holds back as security, released on the contract's release terms (for example half at completion, half after the defect liability period). |
| Mobilisation advance | Money the customer pays before work, recovered as a percentage deduction from each bill until repaid. |
| Receipt | Money received from the customer, linked to the bill it settles (or recorded with a note, such as a mobilisation advance). |
| Receivable | Net amount payable on certified bills that has not been received yet. |
| Inspection request | A request to check completed work before the next stage can start. |
| NCR | Non-conformance report: a recorded quality failure that needs correction. |
| Design file | A drawing or specification in a design folder: a chain of versions V1 to Vn, each with its own status (draft, reviewed, approved, rejected, client rejected), numbered DSG-001 per project (16.1). |
| Drawing document | Our own versioned form of a CAD drawing, made on the server from a DWG or DXF (ADR 0037); every screen reads it, never the original file. |
| Derived file | A file the server makes from a design file version (the drawing document, its thumbnail, a converted DXF), kept beside the version and removed with it. |
| Derivation | The server's processing of one design file version into its derived files, with a status: queued, running, ready, failed or unsupported. |
| Node link | A link from a design file to a location; a file can link to many locations, and a location shows the files linked to it and to what is below it (the Drawings tab of the 3D view). |
| Model mapping | The link from a layer of a placed plan (rooms, backdrop or hidden) and from each region on each placed level to a location node; saving it writes the nodes' shapes (ADR 0039). |
| Plan region | A closed outline in a drawing (polyline, circle or hatch boundary) that can later become a location's shape; not the same as the zone location type. |
| Design freeze | The whole design of a project locked once every file's latest version is approved; reopened only with a reason, and kept in the history (16.1). |
| Snag | A defect found near or after completion, at one location, assigned to a party for fixing and closed only after someone else checks the fix (15.1). |
| Resolution | How a snag was marked done, waiting for its check: fixed (with a photo of the fix) or not a defect. |
| Asset | A handed-over physical element, created from location nodes and BOQ items. Used by the future O&M module. |
| Cortex Analyst | The read-only assistant that answers questions from the records a person may see (label key `assistant`, ADR 0044). It never changes a record and never decides an approval. |
| Conversation | One chat with Cortex Analyst: the questions a person asked in it and the answers given, kept for 90 days after its last question (ADR 0045). Only the person who had it can open or delete it; an answer is shown again only while they keep the rights they had when asking. |
| Adapter | An integration component that translates between an external system and the public API. |
| API key | A secret an adapter sends to call the public API for one tenant. Admins create and revoke keys; only a hash is stored. |
| Approvable record | A record that takes effect only after approval, such as a BOQ submitted for confirmation, a variation, a measurement or a running bill. Identified by its record type key and id (ADR 0011). |
| Statutory approval | A government approval, permission or no-objection certificate (NOC) a project needs from an authority, for example fire NOC or environmental clearance. One row per approval in the project's register, with status (not due, not submitted, submitted, in review, approved, rejected), due date, a note on what it depends on, and once granted its reference number, approval date and validity. Documents move the status from not submitted to submitted to in review; approved and rejected are set by people. |
| Authority | The government body that gives a statutory approval, for example the municipal corporation, the fire services or the pollution control board. Free text on each approval, shown with the label of key `authority`. |
| Statutory document | A file held against a statutory approval: the application, a supporting paper, the authority's letter or another, with the authority's reference number for it. A second person verifies or rejects it; the uploader never decides on their own document. Verified documents are evidence and are never deleted. |
| Approval request | One submission of a record for approval, with the steps copied from the workflow at submission. Pending until every step approves it, or until one step rejects it or asks for changes. Every decision keeps who, when and the comment. |
| Approval workflow | Per tenant and record type: the ordered steps a submission goes through. Each step names its approver (a role or a person) and may apply only from an amount upward. A tenant without its own workflow uses the record type's default. |
| Approver | Who may decide a step: the named person, or anyone with the named role on the project, provided their role has the approve action on the record's module; and any admin, whatever the step names (ADR 0011). Never the person who submitted the request, an admin included. Admins are asked (given the task) only when the step names them or nobody it names can decide it. |

## 4. Tenancy and identity

- **Tenant** is the hard data boundary.
  No query, report, export or AI answer may cross tenants.
- **Identity** and **Membership** are separate records.
  - Identity: phone, email, credentials, preferred language.
  - Membership: identity, tenant, status, organisation role, default project role, and the party the person represents (own company, a vendor, a customer).
- **v1 rule:** one identity has at most one membership.
  A vendor working for two tenants gets two identities.
  The split exists so that multi-tenant login can be enabled later without data migration.
- Uniqueness of phone and email is enforced per tenant, not globally, while the v1 rule holds.
- **Sign-in** (ADR 0016): everyone signs in with a one-time code sent by SMS to their phone.
  Tenant admins may also use email and password, as a fallback; nobody else has a password.
  There is no single sign-on.
- A code is asked for a phone, not a tenant.
  When the phone belongs to members of more than one tenant, the person chooses the company after the code is proven right.
- Customer and vendor users are members of the tenant with restricted roles.
  They are not separate tenants.

## 5. Access control

Access is evaluated in three layers, the same three RDash describes:

1. **Tenant:** the user must be a member.
2. **Project membership:** the user must be added to the project, except tenant admins.
3. **Role permissions:** per module and per action.

Rules:

- **Roles** are tenant data (ADR 0019): every tenant has the system roles admin, project manager and site engineer, and admins add their own.
  A role may see every project without being added to it (the admin role does).
- **Actions** per module: view, create, edit, delete, approve, reject, export. Each module offers the ones that mean something on it.
  Approve and reject on a module decide approval steps of its records; a role without approve is never asked.
- **Field visibility:** sensitive fields are tagged contract money (rates and amounts the customer pays), cost (budget rates and amounts, payments) or margin.
  A role either sees a tag or does not, consistently across screens, grid editor, Excel export, reports and AI answers: the API leaves hidden fields out of every response.
- **Party scoping:** a vendor user sees only the items, orders, snags and progress tied to their own party.
  A customer user sees only what is shared with the customer.
- **Location scoping (optional):** a site engineer can be limited to a subtree, for example Tower 2 only.
- **Approval hierarchy** is configured per tenant and per document type (see [section 17](#17-collaboration-and-workflow)).

## 6. Parties

- One **Party** entity for every organisation: the tenant's own company, customers, vendors, subcontractors, consultants.
- A party has roles (customer, vendor, subcontractor, consultant) and can hold several.
- A party has billing entities (legal name, tax registration, address), because one company can bill from several registrations.
- A party keeps what the GST records say about its GSTIN: legal name, trade name, address, state and status.
- The party import fills them from a lookup when a row has a GSTIN; a GSTIN is never required (ADR 0035).
- A party whose GSTIN the lookup has not answered yet is "GST details pending".
  A background job fetches the details after the import, fills only what is blank, and the person who imported is told once when the file is done.
  Each party with a GSTIN shows as pending, done or failed.
  A pending or failed vendor can still be picked for an order, labelled "GST not checked yet" (ADR 0035).
- A party is added to a project with a project role and a scope (for example "Orders", "Snags").
- Vendor-level data: rate contracts, performance history (quality issues, delays), documents.

## 7. Portfolio and projects

- **Portfolio group** is an optional self-referencing tree per tenant (for example Bangalore > Whitefield, Kadugodi).
  It is for filtering and roll-up reports only.
  It carries no business rules.
- **Project** belongs to exactly one tenant and one customer party.
  It may sit under one portfolio group.
- Project attributes: code, name, vertical pack and version, currency, tax regime, timezone, address and geometry, dates, status.
- **Project status** is a configurable list from the vertical pack, not a fixed pipeline.
  Stage tracking that matters operationally (design, execution, handover) is tracked per location node or package, because phases overlap across a site.
- **Deleting a project** is for admins only and cannot be given to another role.
  Any project can be deleted, whatever is in it: its records (bills, orders, payments and progress included) and its files go for good, after a question that lists them.
  The audit log keeps who deleted it, when, its code and name and how many records it held; the audit entries of its records stay too.
  Its code can be used again; parties, company calendars and other company records stay (ADR 0049).
- Hierarchy example from the user discussion, expressed in this model:
  - Tenant: the contractor company.
  - Customer party: Brigade.
  - Portfolio groups: Bangalore > Whitefield, Bangalore > Kadugodi.
  - Project: "Brigade Whitefield Residences" under Whitefield.
  - Location tree inside the project: Site > Building 1 > Tower 1, Tower 2.

## 8. Location model

### 8.1 Tree

- **Location node** is self-referencing: each node has one parent within the same project.
- Each node has a **node type** from the vertical pack.
  The node type defines allowed child types, display labels, icons, default KPIs and which attributes apply.
- Example building chain: Site > Building > Tower > Floor > Unit > Room.
- Example road chain: Package > Stretch > Segment, plus layers (see 8.2).
  Stretches and segments always cover a chainage range; a package may cover one (a package made from a schedule file starts without), and a structure sits at one chainage.
  Splitting a package by length is refused once it has stretches, so one chainage never lies in two stretches.
- Ancestor and subtree queries ("everything under Tower 1") must be cheap.
  Store the materialised path or a closure structure, not only the parent pointer.

### 8.2 Linear assets

A tree alone cannot represent roads, pipelines or canals well.
Linear nodes add:

- **Alignment:** the reference line, with geometry from GIS.
- **Linear range:** from-chainage, to-chainage, side: left (`lhs`), right (`rhs`) or both (`both`).
  The median between the carriageways is part of the cross-section (18.2), not a side work is reported on.
- **Layer:** for roads, pavement layers (subgrade, GSB, WMM, DBM, BC) are an attribute of the work, not extra tree levels.
  A segment carries allocations per layer.

Progress on a linear node is recorded as a range, for example "DBM, left side, 12+350 to 12+800".
The system computes coverage per layer by merging ranges.
A **range correction** removes a stretch again, for example "WMM, both sides, 2+500 to 3+000, failed density test".
Coverage is the additions minus the removals, applied in the order they were recorded, so a removed stretch can be reported again later (ADR 0018).
Ranges may cross segment boundaries; the system splits them for roll-up.
This avoids forcing users to create a node for every 100 m.
Chainage may start again within a project, for example two bypasses in one contract that both start at 0+000.
A range can therefore name a location, and then reaches only the work there and below it; the location may be left out when the range means one place.
A range that reaches work at two locations using the same chainage on the same side is refused, whether it names no location or one that holds both (ADR 0018).

### 8.3 Geometry

- Any node can carry optional geometry: point, line or polygon, in a defined coordinate reference system.
- Geometry links the node to the spatial viewer and to Photon observations.
- CAD layers and zones map to nodes (see [section 18](#18-spatial-viewer)).

### 8.4 Roll-up

- Progress and value roll up the tree by **weight**, never by plain average.
- Default weight: BOQ value of allocations under the node.
- Alternatives configured per node type: quantity, manual weight.
- Roll-up always states its basis in the UI ("weighted by value").

### 8.5 Assets (O&M readiness)

- At handover, selected nodes and allocations become **assets** with warranty, defect liability end date and documents.
- v1 creates the asset register only.
  Maintenance workflows come with the O&M module.

## 9. Vertical packs

A vertical pack is versioned configuration, owned by Cognecto, which a tenant can extend.

Contents:

- Node types and allowed parent/child rules.
- Location words per node type: the markers ("Tower", "Floor") and named levels ("Basement", "Ground floor", "Terrace") by which a schedule file names locations, read by the project import's outline classifier (20.5).
- Item categories and default units.
- Stage lists per node type or item category (for example Excavation > PCC > Footing > Column > Slab), used by progress entry and by Photon.
- Layer lists for linear work.
- What the 3D space draws (`space`): a stack of level node types in column node types (floors in towers), or a corridor along the alignment (18.2).
- Checklist and inspection templates.
- Default schedule templates (WBS).
- KPI definitions and dashboard layouts.
- Labels and terminology.
- An example project (`exampleProject`), an invented name and code shown as the example in the new project form; never a real project or place.
- Document categories.

Rules:

- A project pins a pack version.
  Pack upgrades are explicit, so a running project never changes under its users.
- Tenants extend packs (add a node type, a checklist, a field).
  They do not edit Cognecto's base definitions.
- v1 ships two packs: Buildings and Roads.

### 9.1 Terminology labels

Every concept has a fixed internal key and a display label.
Keys never change; labels are configuration stored as key-value pairs.

- **Keys** are used in code, database, API, domain events, audit records, automations and adapters.
  Example keys: `customer`, `site`, `package`, `sub_item`, `allocation`, `period`, `running_bill`, plus every node type key.
- **Labels** are what users see on screens, reports, Excel headers, notifications and AI answers.
- **Resolution order** (most specific wins):
  1. Project override.
  2. Tenant override.
  3. Vertical pack label.
  4. System default label.
- Each label has singular, plural and optional short forms (for example "Running bill", "Running bills", "RA bill").
- Languages use the same mechanism: a label set per language, so translation and renaming are one feature.

Examples:

| Key | System default | Buildings pack | Roads pack | Possible tenant override |
|---|---|---|---|---|
| `site` | Site | Site | Package | Project area |
| `customer` | Customer | Customer | Employer | Client |
| `sub_item` | Sub-item | Sub-item | Sub-item | Item breakup |
| `running_bill` | Running bill | Running bill | IPC (interim payment certificate) | RA bill |
| `period` | Period | Month | Month | Cycle |

Rules:

- A label is display only.
  Logic, permissions, filters and integrations always use the key.
- Excel import accepts both the key and any current label as column headers, so renaming never breaks an upload template.
  Exports use labels in the header and carry keys in a hidden row so the file can be re-imported.
- Search matches both labels and keys.
- Changing a label is audited and takes effect immediately everywhere; no data is migrated.
- Labels must be unique within a context, so two different keys never show the same name on one screen.

### 9.2 Item categories and stage lists

Each vertical pack has a fixed list of item categories, and a stage list for each, plus a default stage list.
A category's key is the key of its stage list; its name is the label of that key (9.1).

Rules:

- A BOQ item's category is one of its project's pack categories, or empty.
  It is checked when an item is added or edited on screen, through the API and on import.
- The category picks the stage list of the item's progress (12.3).
  An item without a category uses the default list, Started / Completed.
- Stages count for their weight of the item's work: reaching a stage means the weights of that stage and every stage before it are done.
- Leaf items and groups both carry a category.
  On a leaf it picks the stage list; stages are recorded on allocations, which only leaf items have.
  On a group it is the category its new sub-items start with: a sub-item added under a group, on screen or by a variation, takes the group's category unless another is chosen.
  Changing a group's category does not change its sub-items.
- The BOQ import reads a "Category" column (also headed "Trade" or "Work type"), matching category names or keys in any case.
  Any other value is an error on its row that lists the allowed names; an empty cell keeps the saved category.
  The dry run notes, once for the file, how many leaf items will have no category.
  The BOQ export has the column, with category names, so an exported file imports back unchanged.
- Changing the category of an item with progress recorded by stage needs the person to confirm it, on the BOQ screen.
  The recorded progress entries stay as they are (progress values are never overwritten, 12.2); later entries use the stage list of the new category.
  A file never makes that change: its row is an error.
- The lists and weights are fixed in the packs for now and shown read only under Company settings, Progress stages (shortcut 89).

Buildings:

| Category | Stages and weights |
|---|---|
| Structure (`structure`) | Shuttering 20%, Reinforcement 30%, Slab cast 40%, De-shuttering 10% |
| Masonry (`masonry`) | Blockwork 60%, Plaster 40% |
| Finishes (`finishes`) | Base coat 40%, Finish coat 60% |
| None (default) | Started 50%, Completed 50% |

Roads have no item categories yet: every road item uses the default list, Started 50%, Completed 50%.
Linear road work is mostly recorded by layer over a chainage range instead (8.2).

## 10. Contracts and BOQ

### 10.1 Contract

One entity, two directions:

- **Upstream contract:** tenant to customer.
  Holds the customer BOQ with customer rates.
  Drives running bills to the customer and revenue.
- **Downstream contract:** tenant to vendor or subcontractor.
  Purchase orders and work orders.
  Drives cost.

Contract attributes: parties, direction, type, value, dates, payment terms, retention %, retention release terms, advance and recovery terms, tax terms, status, documents.

**Payment terms** feed the cash flow forecast (see [section 13.1](#131-cash-flow-vs-budget)):

- Upstream: credit days from certification to receipt, retention % and release (for example 50% at completion, 50% after the defect liability period), mobilisation advance and its recovery % per bill.
- Downstream: credit days from invoice to payment, retention, advance.
- Terms are copied to each bill when it is created, so changing a contract later never rewrites past bills.
Contract types supported in v1: item-rate, lump-sum with milestone schedule.
Further types (percentage, cost-plus) come through configuration later.

### 10.2 BOQ item

- Belongs to one contract.
- Fields: code, name, description, category (one of its vertical pack's item categories, 9.2), unit, quantity, rate, amount, tax, section, optional image and guideline.
- The unit of measure is labelled through the label key `measure_unit`, kept apart from the `unit` node type of a building so renaming one never renames the other.
- Optional dimension fields (L, B, H, N) with computed quantity.
- The BOQ grid has no description column: the name cell's tooltip shows the name when the cell cuts it off, and also shows, even when the name fits, a description that says more than the name (deliberate, so the description is never hidden).
- **Sub-items:** items form a hierarchy of any depth (item > sub-item > sub-sub-item).
  Example: 1 Earthwork > 1.1 Excavation > 1.1.1 Soft soil, 1.1.2 Hard rock.
  - Quantity, rate, allocation, progress, measurement and billing live on leaf items.
  - A parent's amount is always the sum of its children; parents never hold their own rate.
  - In Excel, levels come from the item code (1, 1.1, 1.1.2) or an indent column.
- Reusable groups of items are **assemblies** in the library (see 10.5); inserting an assembly creates a parent with sub-items.
- **Status lifecycle:** Draft > Requested > Confirmed, plus Proposed (a new item on a submitted variation) and Cancelled.
  Changes and cancellations of confirmed items are variation lines, not statuses (ADR 0012).
  Work orders and purchase orders may only reference Confirmed items (configurable as warning or block).
- **Contract values are fixed once confirmed.**
  The quantity and rate a confirmed item was agreed at are never overwritten.
  Any later change to quantity or rate, and any new item, comes through a variation (see [section 10.7](#107-variations)).
  The current quantity of an item is its original quantity plus approved variation changes.
- Items not in the original tender are flagged **non-tendered** and reported separately.
  Non-tendered items always belong to a variation.
- Confirmed items are cancelled, not deleted.
  Draft items, never submitted, may be deleted with their sub-items, which must all be drafts too; each deletion is in the audit log.
  An item with quantities assigned to locations cannot be deleted until those are removed (progress and activity links hang on them).
  Activities that name a deleted item keep the name as pending linked work, and link again once an item with that code has quantities placed.

### 10.3 Budget

- Each upstream BOQ item carries a budget quantity and budget rate (the tenant's internal cost estimate).
- Downstream order lines link in one of two ways:
  - **Work order lines** (subcontract and labour) link to an upstream BOQ item, and optionally to allocations.
    The work is the same scope, sold upstream and bought downstream.
  - **Material and service order lines** link to a resource and a cost code.
    A material such as cement is consumed by many BOQ items, so it reaches items through rate analysis and issues to allocations, not through a direct link.
- **Budget guardrails:** warn or block when ordered quantity exceeds budget quantity, or order rate exceeds budget rate.
  Behaviour is configured per tenant.
- **Excess resolution:** an order line that passes a guardrail with a warning must record how the excess is resolved:
  - **Recoverable:** linked to a customer variation (proposed or approved).
    The excess stays blocked for payment until the variation is approved, if the tenant configures it that way.
  - **Absorbed:** accepted as tenant cost, with a reason and an approval.
    Absorbed excesses are reported as margin leakage.

### 10.4 Allocation

- An **allocation** assigns part of a BOQ item's quantity to a location node, optionally with a linear range and layer.
- Example: "Brickwork 230 mm, 1,200 m3" splits into 600 m3 Tower 1 and 600 m3 Tower 2.
- Sum of allocations must equal the item quantity, or the remainder shows as "unallocated".
- An item with no quantity cannot be allocated yet (ADR 0026): the BOQ grid's "Assigned" cell says "Add a quantity first" and opens the quantity to fill.
- Progress, measurements, inspections and observations attach to allocations.
- Allocations can be imported from Excel (section 20.2), matched by item code, location code, layer, chainage range and side; a blank range and side are the location's, as when assigning on screen.

### 10.5 Libraries

- Tenant-level **element libraries** hold reusable items and assemblies with standard descriptions and rates.
- Items can be imported from a library, another project, a rate contract or Excel.

### 10.6 Rate analysis

- Optional breakdown of an item's budget rate per unit into resources: material, labour, equipment, overheads.
  Example: 1 m3 concrete = cement, sand, aggregate, labour hours, mixer hours.
- Rate analysis is internal cost, never billed, and is hidden from roles without cost access.
- Leaf quantity x rate analysis gives planned resource needs (for example cement per month), which supports material planning later.
- Rate analysis is separate from sub-items: sub-items split the scope, rate analysis splits the cost of one unit.

### 10.7 Variations

A **variation** is the only way to change a confirmed upstream contract's scope or rates.

- Belongs to one upstream contract.
- Fields: number, title, reason (from a configured list: customer instruction, design change, site condition, quantity re-measure, other), customer reference (instruction letter, drawing revision), raised by, dates, status, documents.
- **Lines:** each line is one of:
  - a quantity change on an existing item (+ or -),
  - a rate change on an existing item, with an effective date,
  - a new item (created as non-tendered, with its own code, unit, quantity and rate).
- **Status lifecycle:** Draft > Submitted > Approved, Partly approved or Rejected, through the approval engine (ADR 0011). Withdrawn comes with withdrawing a submission (shortcut 40).
  The customer may approve a different quantity or rate than proposed; both values are kept.
- Only **approved** lines change the item's current quantity and rate.
  Allocations and progress may run ahead on lines of a submitted variation; such work is flagged "ahead of approval" in the item position view, and nothing on a pending line is billed or certified until it is approved (open question 11, ADR 0012).
- Downstream excesses marked recoverable (see [section 10.3](#103-budget)) link to a variation, so the report "costs waiting on a customer variation" is always available.
- Downstream contracts have their own variations with the same structure.
- Reports: original contract value, approved variations, pending variations, rejected variations, and revised contract value.

### 10.8 Cost codes

- A tenant-level tree of **cost codes** for cost that belongs to no single BOQ item.
  Examples: site staff, site office, security, equipment hire, power, materials consumed across items, insurance.
- Vertical packs ship a default cost code tree; tenants extend it.
- Every downstream cost (order line, vendor bill line, own expense) references either a BOQ item or a cost code.
- Project margin = upstream earned value - (item costs + cost code costs).
  Item margins alone overstate profit, so reports always show indirect costs next to them.

## 11. Schedule

- **Activity:** WBS code, name, owner, planned start and end, duration, actual start and end, status, percent complete, dependencies.
- Dependency types: finish-to-start, start-to-start, finish-to-finish, start-to-finish, with lag.
- Activities may link to allocations.
  When linked, activity progress can be derived from allocation progress.
- Activities may also be non-physical: approvals, design, procurement, clearances.
- **Baseline:** a frozen copy of planned dates and of the cost loading per allocation (see `adr/0005-frozen-cost-loading.md`).
  Multiple baselines allowed; one is active.
  Planned progress curves come from the active baseline.
- **Cost loading:** each activity's linked allocation value is spread over its planned dates along a cost loading curve: linear (the default), front-loaded, back-loaded or S-shaped.
  The curve is the activity's own, else the one set for the BOQ item's category (a project or tenant setting), else linear.
  An allocation linked to several activities is split between them by link weight.
  Curves and weights are read when a baseline is frozen; frozen baselines keep theirs.
  The sum over all activities gives the planned value per period, which feeds the baseline cash flow (see 13.1).
- The system computes projected dates, slack, the critical path and delay from dependencies and actuals, on the project's working calendar (see `adr/0014-schedule-calculation.md`).
  Actual start and finish of an activity with linked work come from the progress recorded on that work.
  Late work whose dates were set by a predecessor's link (later than its own plan and the data date) names that predecessor, its **driving predecessor**, on the schedule ("Pushed by A1010").
  An activity's planned percent is weighted by the value of its linked work; without linked value it falls back to the share of its dates gone by, and says "by time", as the project's planned percent is always by value.
- **Hindrance register:** a record of events blocking work (site not available, drawing pending, customer decision pending), linked to activities and nodes, with start and end dates.
  It supports extension-of-time discussions.
- **Schedule import:** activities import through the import engine (section 20.2) from Excel or a schedule file, matched by WBS code (by Activity ID for Primavera P6 files).
  The file owns names, planned dates, owners and predecessors (written MS Project style, "1.2SS+2d"); a duration gives a missing finish; actual dates stay as recorded.
  Parents come from dotted codes, also of activities already in the schedule; summaries span their activities and hold no links of their own.
  Location and BOQ item columns link each activity to the allocations they name; a re-import links work assigned since, keeps the weight of links it keeps, and replaces links set by hand.
  A location or BOQ item the project does not have yet is a warning, not an error: the activity keeps the names as pending linked work and links once they exist with work assigned.
  An item named by its code and description ("2.1 Earthwork excavation", as P6 UDFs often hold it) is matched by the code.
  Only a location name that matches several locations stops the row.
  Predecessors outside the file and the schedule are skipped with a warning; dependency loops are errors.
- **Importing over a schedule (`adr/0047-replacing-a-schedule-on-import.md`):** when the project has activities, the import asks whether to override or rebase them.
  Override removes them all and adds the file's; rebase asks for each difference what happens to it.
  An activity in use (in a baseline or a closed period, with progress on its linked work, actual dates, observations, tasks or comments) is never removed: it rules out an override, and a rebase keeps it with the summaries above it.
  A revert brings removed activities back as they were.
- **Schedule files:** MS Project (`.mpp`, MSPDI XML, MPX) and Primavera P6 (XER, PMXML) are read into a schedule document first, so every format takes one path into the import (`adr/0025-schedule-converter.md`).
  MS Project XML is read by the API itself; the other formats go through the schedule converter, and without it only MS Project XML can be imported.
  A project import that cannot reach the converter retries on its job's policy and says when and which attempt of how many; its uploader can discard it meanwhile and upload MS Project XML, and after the last attempt it fails saying the converter is not running (not that the file could not be read).
  A file holding several projects asks which one to import.
  P6 Activity IDs, activity codes and UDFs are kept with each activity, owned by the file, and shown in the activity's detail on the schedule (codes also on its row); predecessors name activities by Activity ID, or by unique id when there is none, never by a WBS code that many P6 activities share.
  Durations and lags arrive in hours with each calendar's hours per day and are converted to working days once (shortcut 86 until that lands).
  The milestone flag is not kept yet (shortcut 83).
- **Project from a schedule file:** a project import (section 20.5) creates a project with its activities, links, calendar and baseline 1 from one schedule file.
  Baseline 1 holds the file's baseline dates, or the imported planned dates when it has none; it freezes no cost loading, because no allocation exists yet, so a new baseline is saved once quantities and rates are in.
  Each activity keeps the locations and BOQ items it is meant for as pending linked work, and links to each allocation as soon as it is created.
- **Schedule from the BOQ (`adr/0050-schedule-from-the-boq.md`):** a project with a BOQ and no activities can build its schedule from the BOQ.
  Every item that is not cancelled becomes an activity with the item's code; groups become summaries.
  Each activity gets the overall tentative dates unless its own are given, inside them; no dependencies or baseline are made.
  The activity stands for its whole item: it links to all work assigned to it, also later, until someone chooses its links by hand.
  It is saved as an import batch, so the import log can revert it.
- **Editing planned dates:** the planned dates of any schedule's activities can be changed on the schedule page.
  A summary has none of its own: it spans the activities under it, and changing its date changes theirs.
  Frozen baselines do not move, and every change is in the audit log.
- Import and sync with MS Project and Primavera happen through adapters (see [section 21](#21-integration-layer)).

## 12. Progress model

This is the centre of the product and the main difference from RDash.

### 12.1 Progress values

For each allocation (and activity), the system keeps separate values:

| Value | Source | Meaning |
|---|---|---|
| Planned | Active baseline | Where we should be on a date. |
| Reported | Site team entry | What the site says is done. |
| AI estimate | Latest shown or accepted observation | What vision AI sees. |
| Measured | Measurement book | Verified quantity with dimensions. |
| Certified | Customer-approved running bill | Quantity the customer has accepted for payment. |

Normally Certified <= Measured <= Reported.
Violations are flagged.

### 12.2 Progress entry

- Every change is a **progress entry**: target (allocation or activity), quantity or percent, optional stage, optional linear range, date of work, evidence (photos, video), source, author, timestamp.
- Sources: manual, measurement, import, AI accepted.
- Current reported value is the cumulative sum of entries, not an editable field.
  Corrections are new entries with a reason.
  On linear work a correction is a range correction, so coverage on the map and the quantity go down together (8.2).

### 12.3 Stage-based progress

- Progress can be entered by stage ("Slab cast") and converted to percent by the stage weights of the item's stage list: its category's, or the default list (9.2).
- Photon reports stages using the same lists, so human and AI values are comparable.

### 12.4 Variance signals

- Reported vs planned: schedule slippage.
- Reported vs AI estimate: possible over-reporting or stale updates.
  Screens say where the site team stands against the AI ("Site 31.5 pts below AI", "Site 12.0 pts above AI", "Matches AI" when it rounds to 0.0), never a bare signed number.
  Neither direction is wrong in itself, so the colour says how much a check is needed: amber at the project's variance threshold, neutral from half of it, green below.
- Reported vs measured: unverified work.
- Thresholds are tenant and project settings and generate tasks or alerts.

### 12.5 Daily progress report

- The DPR is generated from entries, inventory movements, manpower, equipment, hindrances and the daily log.
- The site team only enters data.
  The system writes the report, branded per tenant.
- **Built (ADR 0041):** the report of any day, from that day's progress entries, the schedule links and the active baseline, with the optional **daily notes** of the site team (today's work, blockers, tomorrow's plan, photos) and the hindrances still open.
  Schedule and Progress read the same entries, so an activity's figure in the report is its linked work's, never a second number.
  Manpower, equipment and materials consumed are not built yet (shortcut 169).

### 12.6 Period review

Progress is reviewed every period, not only at completion.

- **Period:** a project setting (weekly or monthly) with a close day (for example the 25th, or the last Friday).
  A changed period setting applies from the next period opened; periods already opened keep their dates.
- **Plan, Target, Achieved:**
  - Plan comes from the active baseline and is never edited during the period.
  - Carried over is what the baseline planned before the period started and was not done by its start (planned by period end, less planned in the period, less done before it), never more than the work left.
    It needs no activity in the period itself: the first period of a project whose programme started earlier carries over everything missed before it.
  - Target is proposed at period start as the plan for the period plus the work carried over into it, capped at the work left, and adjusted by the project manager to what is realistic.
    An allocation with no stored target is reviewed against the target that would be proposed, so a period opened before carried-over work was proposed still shows it.
    A target of zero is a real value, shown like any other.
  - Achieved is the sum of progress entries in the period (including accepted AI observations).
  - Each item stands behind (short of a positive target by more than the threshold), on target, ahead (more than a positive target done), unplanned (work done against a target of zero) or nothing (no target, no work).
- **Period close:** the system freezes a snapshot per allocation and activity: plan, target, achieved, AI estimate, measured, and variances.
  The target frozen is the one the period was reviewed against, the proposed one where none was stored; a snapshot without a target is reviewed against zero and never gets a proposed target worked out again.
  Carried-over work of a closed period is worked out from its frozen plan and done-before figures, so it never changes either.
  Measured is the approved measurement book quantity dated up to the period's last day; activity dates and shares are as at that day.
  Snapshots are append-only, so periods compare honestly and reports can be regenerated exactly.
- **Variance review:** items behind target by more than a configured threshold are listed.
  A closed period keeps the threshold it closed with.
  The project manager records a reason (from a configured list: hindrance, material, labour, design, customer) and a recovery action, on the behind row itself.
  This can happen as soon as an item falls behind while the period still runs: the review is kept on the period's target and moves into the snapshot at close, where it can still be edited.
  Each recovery action becomes a task with an owner and due date, and is checked at the next review.
- **Period report:** a PDF generated from the snapshot of a closed period, in an internal version and a customer version without cost data (no rates, amounts, costs or margins).
  It is regenerated on every download, never stored; entries recorded after the close never change it (ADR 0017).

## 13. Measurement and billing

- **Measurement book (MB) entry:** allocation, dimensions (L, B, H, N), computed quantity, location or range, date, measured by, checked by, photos.
- Entries go through maker-checker approval.
- **Running bill (upstream):** selects approved measurements since the last bill, applies rates, deductions (retention, advance recovery, tax), and produces a bill for the customer.
  - Bills are **cumulative**: each line shows up-to-previous, this bill and up-to-date quantity and amount.
    The amount payable is up-to-date minus up-to-previous, so a customer correction on an earlier bill flows through automatically.
  - Each line holds **claimed quantity** and **certified quantity**.
    When the customer certifies less than claimed, the line records a reason from the certification reasons setting (default: not jointly measured, quality issue or rework, exceeds approved quantity, rate under dispute, documents pending, other with a comment; ADR 0013).
    Uncertified quantity carries forward and can be claimed again on the next bill.
  - Lines bill approved quantity only, at the rate in force on each measurement's date; quantity on submitted variations is never claimed or certified (ADR 0012, ADR 0013).
  - Customer certification sets certified quantities per allocation.
- **Vendor bill (downstream):** vendor invoice checked against order, goods receipt and measured work (three-way match).
  This is a deterministic rule check, with AI only assisting data extraction from invoice documents.
  - **Back-to-back check (optional):** for work order lines linked to an upstream item, the vendor's cumulative billed quantity at an allocation is compared with the upstream quantity at the same allocation.
    The basis is a tenant setting: reported, measured or certified.
    The behaviour is warn or block, like budget guardrails.
    It is optional because paying a subcontractor before the customer certifies is normal practice; the check makes the exposure visible, it does not forbid it.
  - Vendor bills are cumulative in the same way as running bills.
- **Payments:** received from customer and made to vendors, linked to bills.
- Cash flow, budget vs actual and margin reports derive from these records.

### 13.1 Cash flow vs budget

- **Baseline cash flow:** planned amount per month, from the cost-loaded baseline schedule or uploaded from Excel.
  Kept for inflow (from the customer) and outflow (to vendors and own costs).
- **Actual cash flow:** filled from records.
  The basis is selectable per report: billed, certified, received (inflow) or committed, invoiced, paid (outflow); received and paid are the defaults.
- **Forecast:** actual to date plus remaining planned amounts re-spread over projected dates from the schedule, then shifted by payment terms (ADR 0015):
  - Inflow: work billed but not yet received is expected at certification date plus credit days; future work is expected at its projected billing date plus certification days plus credit days.
    Bills already made use the terms copied to them; bills not made yet use the contract's current terms.
    Retention and advance recovery are deducted per bill and retention release is added on its release dates.
  - Outflow: vendor bills at invoice date plus credit days; open commitments at their expected delivery or work date plus credit days.
  - The forecast states its basis per line (certified, billed, measured not billed, planned), so finance can see how much of it rests on evidence.
- **Views:** monthly, quarterly and yearly, calendar or financial year (April to March), per project and across the portfolio.
  Each view shows monthly and cumulative values for baseline, actual and forecast, plus net cash.
- **Chart:** cumulative S-curve with monthly bars and clearly named series.
- **Flags:** periods deviating from baseline beyond a threshold are flagged and need a recorded reason.
- Baseline cash flow is versioned with the schedule baseline; re-baselining keeps the earlier curve for comparison.
- Cash records (receipts and payments) link to the bill they settle, so every amount traces back to bill lines and BOQ items.

### 13.2 Cost position

Per BOQ item and per cost code, at project and portfolio level:

| Value | Source |
|---|---|
| Budget | Budget quantity x budget rate, or cost code budget. |
| Committed | Open value of order lines (ordered minus invoiced). |
| Actual | Approved vendor bills and own expenses. |
| Estimate to complete (ETC) | Remaining quantity x current expected rate, defaulting to budget rate, editable by the project manager with a reason. |
| Estimate at completion (EAC) | Actual + committed + ETC. |
| Forecast margin | Revised contract value (with approved variations) - EAC. |

- ETC changes are recorded as entries, like progress, so the margin trend can be shown over periods.
- Period snapshots freeze the cost position together with progress.

### 13.3 Item position

The item position is a derived view per allocation (rolled up to BOQ item and location node).
It lines up scope, work and money so gaps are visible on one row.

| Group | Values |
|---|---|
| Scope | Original quantity, approved variation quantity, current quantity, pending variation quantity, allocated quantity. |
| Work | Planned, reported, AI estimate, measured. |
| Upstream money | Claimed, certified, billed amount, received amount. |
| Downstream money | Ordered (work orders), received or measured for vendor, vendor billed, paid. |
| Gaps | Reported not measured, measured not claimed, claimed not certified, vendor billed beyond upstream basis. |

- Nothing in this view is stored; it is computed from the records it lists.
- Values the user's role may not see (vendor rates, margins) are hidden by the same field visibility rules as everywhere else.

## 14. Procurement and inventory

- **Purchase request:** raised by site, linked to allocations or BOQ items.
- **RFQ:** items, invited vendors, vendor portal for rates, live comparison, award.
  Not built: vendors do not bid or sign in. Staff record the vendor's offer as a vendor proposal and approve it (ADR 0032).
- **Order:** downstream contract (purchase order or work order).
  Work order lines link to upstream BOQ items; material and service lines link to a resource and a cost code (see [section 10.3](#103-budget)).
- **Goods receipt (GRN):** quantities received against order lines.
  Built minimally as received and executed quantity entries on order lines (append-only), enough for the three-way match (ADR 0032).
- **Inventory:** stock per store (site or warehouse), with receipts, issues to allocations, transfers, damage and returns.
- **Equipment** (needed for roads): equipment register, daily hours, fuel, idle and breakdown time, linked to activities.
  v1 keeps this simple: a daily log per equipment.

## 15. Quality

Quality is continuous, not only a final snag stage.

- **Inspection and test plan:** per item category, from the vertical pack, defining required checks and tests per stage.
- **Inspection request:** raised when a stage is complete at an allocation or linear range.
  Statuses: requested, approved, rejected, approved with comments.
  Configurable **gate:** the next stage cannot be reported until the inspection is approved (for example WMM after GSB).
- **Test results:** lab and field tests (cube strength, compaction, bitumen content) with values, limits and pass or fail.
- **NCR:** raised on failure, assigned to a party, closed with corrective action and evidence.
- **Snag:** defect near or after completion, with location, photos, assigned party and maker-checker closure (before and after photos). See 15.1.
- **Checklists (recce):** generic checklist instances from templates, used for surveys, handovers and audits.

### 15.1 Snags (ADR 0033)

- A snag belongs to one project and one location node, with a number per project (SNG-001), a title, an optional description and exact spot, and optionally the BOQ item it is in.
- It is raised by the team, for itself or on behalf of the customer.
- **Responsible:** a party that must fix it, and a team member (assignee) who follows it up. Both optional. An assignee gets a task, due on the expected date of closure.
- **States:** open, fixed and to be checked, closed. Overdue means open and past the expected date of closure.
- **Marking fixed** (the assignee, or a role with edit on snags) needs remarks and a photo of the fix, or remarks alone for "not a defect".
- **Closing** (approve on snags) is never done by the person who recorded the fix. Sending it back, or reopening a closed one (reject on snags), needs a note and a new photo for the next fix.
- Every step is kept in the snag's history.
- **Report:** PDF with counts and, per snag, the photos of the defect beside the photos of the fix; or the list as Excel. Both can be limited to a status or a company.
- Default roles: project managers do everything; site engineers raise, change and mark fixed, but do not close or delete.

## 16. Documents and drawings

- **Document:** file with category, version chain, status, author, linked entities (project, node, item, contract).
- **Versioning:** a new version supersedes the previous one.
  Only the latest approved version is shown to site roles by default.
- **Approval:** maker-checker per document category.
- **Drawing register:** drawings with number, revision, status (for construction, for approval, superseded).
- **Transmittal:** a record of documents sent to or received from a party, with date and acknowledgement.
- **Correspondence:** formal letters logged with reference numbers and linked entities.
- CAD and GIS files are documents too, with extra spatial processing (see [section 18](#18-spatial-viewer)).

### 16.1 Design files (ADR 0043)

The design side of a project, as RDash shows it: folder tabs, files with versions and a review status, and a freeze.

- **Folders:** a tab per kind of file, each with sub-folders one level deep. Only an empty folder is deleted.
- **File:** name, free-text type (suggestions: drawing, CAD file, layout, specification ...), folder, and a number DSG-001 per project. Its content and status are in its versions; the file shows its latest version's status.
- **Version:** an uploaded revision, V1 to Vn, from an allowlist of file types up to 100 MB. A new version can be uploaded at any time until the design is frozen; earlier versions keep their status and cannot be decided any more.
- **Statuses of a version:** draft, then optionally reviewed, then approved or rejected; an approved version can be marked client rejected, with a reason. Rejected and client rejected need a reason and give the uploader a rework task.
- **Maker-checker:** nobody reviews, approves or rejects a version they uploaded. A new version gives a reviewer (someone who can approve, the project manager first) a task.
- **Design freeze:** needs at least one file and every file's latest version approved. Frozen, nothing is uploaded, decided, moved or deleted. Reopening needs a reason; every freeze and reopening is kept.
- **Design status of the project:** design pending (no files), design review, design frozen. Derived, not stored.
- **Rights:** module `design` (view, create uploads, edit renames and moves, delete, approve marks reviewed, approves and records a customer rejection, reject) and module `design_freeze` (edit freezes and reopens). Default roles: project managers do everything, site engineers only look.
- **Links to locations:** a file is linked to any number of locations of its project (needs `design` edit; allowed while the design is frozen, since a link changes no file); every location added or removed is a history row. A location's Drawings tab in the 3D view lists the latest version of the files linked to it or to anything below it, and the file page has "Open in 3D" for a linked location.
- **Plans on levels (ADR 0039):** a ready DWG or DXF is placed on levels of a tower from its file page (needs `locations` edit; open while the design is frozen); the plan then shows on those levels in the 3D view, on an isolated level or with the Plans toggle. A version that is not approved may be placed and is badged.
- **Mapping regions (ADR 0039):** the rooms of a placed plan are matched by name to the units and zones of each level and confirmed; saving gives those nodes a shape in the 3D view. A new version of the drawing is applied to the placement by "Update to V3", which keeps the mapping by region key and lists rooms that are gone.
- **Picked rooms (ADR 0039):** where a plan draws rooms as loose wall lines, a room is picked by clicking inside it (layers taken as walls and the width of an opening to close are set by the person); it is named from the text inside, kept with the plan and mapped like any region.
- **Drawings (ADR 0037, 0038):** a DWG or DXF version is turned by the server into a drawing document, with a thumbnail, and shown in the browser; the page says "Preparing the drawing" until then, and a failure shows its reason with "Try again". Preparing changes no design file, so it works while the design is frozen. Without a converter, drawings still upload and download.
- Comments with mentions are on the file (ADR 0022).

### 16.2 Statutory approvals

- **Register:** per project, the government approvals and NOCs the work needs, with authority, status, due date, dependency note, reference number, approval date and valid-until date.
  Five figures head the register: total, approved, waiting for approval (submitted or in review), overdue (past the due date and not approved) and rejected.
- **Status:** follows the documents.
  An approval is not submitted without a document, submitted when one is uploaded, and in review once one is verified or rejected.
  When its last document is deleted, a submitted or in-review approval is not submitted again; verified documents are never deleted, so nothing reviewed is left.
  Approved and rejected are never set automatically, and documents never change them: the authority's letter can be filed against an approval it has answered.
  The documents drawer offers Approve once any document is verified and Reject once any rejected document is not replaced, side by side, to people with edit.
  The status select still allows any change.
- **Documents:** each approval holds documents (application, supporting, authority letter, other) as PDF or image up to 25 MB, kept in object storage ([ADR 0008](adr/0008-object-storage.md)).
- **Verification:** single-step maker-checker.
  A second person verifies a document, or rejects it with a comment.
  Uploader, reviewer, time and comment are kept.
  A rejected document is replaced once, by a new upload that links to it; the replaced document shows its replacement and no longer counts as rejected.
- **Rules:** the uploader cannot decide on their own document.
  A verified document cannot be deleted, and an approval holding one cannot be deleted.
- **Access:** module `statutory`.
  Everyone on the project can view; create uploads, approve verifies, reject rejects, delete removes anyone's unverified documents.
  By default the project manager and the site engineer upload and verify.
- **Place:** the Execution group of the project sidebar.
- **Notifications:** reviewers are told of a submitted document, the uploader of its verification or rejection, and everyone on the project who can view the register when an approval is added or set as Approved.
  A deleted document takes its notifications with it.
- Not on the generic approval engine yet ([ADR 0046](adr/0046-statutory-approvals.md)).

## 17. Collaboration and workflow

- **Comment:** on any entity, with mentions and attachments, including pinned comments on a point in a photo or drawing.
  v1 (ADR 0022): plain-text comments on the records in `ENTITY_TYPES`, with mentions; reading, writing and being mentioned need view on the record's module. No attachments, pins or editing yet (shortcut 80).
- **Task:** assignee, due date, status, description, link back to the exact entity and location.
  Any comment can become a task (one per comment); the task keeps the comment it came from.
  Every task is created through one service that notifies the assignee, whether a person, the approval engine, the period review or a snag creates it.
  A task a feature creates is managed by it (approval, period, snag) and never changes by hand; a managed task the feature no longer needs is cancelled, not deleted (ADR 0034).
- **Approval workflow engine:** one generic engine for every approvable record (BOQ change, order, bill, measurement, document, inspection); see ADR 0011.
  - Workflow definitions are configured per tenant and record type: steps, approver rules (role, person, amount threshold), parallel or sequential, escalation timers.
  - Actions: approve, reject, hold, request changes, delegate.
  - Every decision is recorded with person, time and comment.
  - v1 (ADR 0011): sequential steps; approve, reject and request changes. An admin may decide any step, never their own submission.
- **Notifications:** in-app, email and WhatsApp, with reminders until a task closes.
  Channels and frequency are user and tenant settings.
  v1 (ADR 0022): in-app always, and email per kind (mention, task given, overdue reminder, GST details fetched, statutory document to verify, statutory document decided, statutory approval granted) by the `notificationEmail` setting, where a kind missing from a saved setting takes its default, which each person can override for themselves; `gst_lookup_done` is the end of a party import's background GST fetch.
  Emails are sent by background jobs. Reminders go once a day per overdue task, in the project's timezone, until it closes.
  WhatsApp (shortcut 79) and configurable frequency or digests (shortcut 81) come later.
- **Automations:** simple rules ("no progress on an activity for 5 days, escalate to project manager").
  Rules are data, evaluated by the core, not code per tenant.

## 18. Spatial viewer

Two views over the same location tree: the GIS map (ADR 0009) and the 3D space (ADR 0027).

### 18.1 Map

- **Map layer:** project and node geometries, alignments, satellite or drone imagery.
- **Progress overlay:** colours nodes or linear ranges by reported, planned, AI estimate or variance.
- **Observation overlay:** shows Photon observations at their frame position on every map; on a road map, an observation without one is drawn along its chainage range.
- **Roads:** the GIS alignment is primary; chainage ranges are drawn along it per layer.
- The map stays the place to find a site, draw a site boundary or a building footprint, and import an alignment.
- Real-site work will refine formats and coordinate handling.

### 18.2 3D space

- **A view of the location tree, never a second source of truth.**
  Everything the panel shows already hangs off location nodes: allocations, activities, progress entries, observations, tasks and comments.
  The 3D space only gives each node a shape; clicking a shape selects its node.
  No business rule lives in the viewer: figures come from the same services as the progress, BOQ and schedule screens, so they match exactly.
- **Shapes per node:** a node shape holds a footprint, a base elevation and a height, with its source.
  - Now (Phase A): `generated` from a few questions.
    The user draws a tower footprint on the map and gives the typical floor height, the ground floor and basement floor heights and the ground level; the floors are generated in tree order, basements below ground.
  - Next (backlog H1): 2D DWG or DXF plans per floor, lined up by two reference points; closed outlines become zones mapped to nodes, and the plan is drawn on its floor slab.
  - Optional (backlog H2): IFC models, whose storeys map to floor nodes and spaces to zones.
  - All sources write the same node shapes, so the viewer does not care where a shape came from.
    Regenerating from the questions never touches `dxf` or `ifc` shapes.
- **Mapping:** each CAD layer, zone or IFC element is mapped to a location node, not to a package or contract.
  Unmapped layers stay as reference only.
- **What to draw comes from the vertical pack** (`space` config), never from core code: a stack (a column node type, such as a tower, of level node types, such as floors) or a corridor.
- **Buildings:** stacked floors on their tower's footprint, coloured by progress.
  Users explode the floors apart, isolate one, and drill down: site, tower, floor.
  A floor is the smallest shape for now (shortcut 107).
- **Roads:** a layered corridor on terrain.
  The cross-section template is swept along the alignment, one ribbon per pavement layer and lane, with vertical exaggeration so thin layers read clearly.
  Each ribbon is coloured by its own coverage, so "WMM done to 12+800, DBM only to 9+400" shows at a glance.
  Layers can be toggled or peeled apart, and a section cut at a chainage shows the layer stack there with each layer's status.
  Terrain comes from the elevation tiles the maps already use.
- **Colour modes:** progress, variance, schedule status, and AI estimate against reported, with the same scales and legend as the other screens.
  Colour is never the only signal: labels and a table of every node carry the same figures.
- **Time slider:** replays the model timeline, planned against achieved, month by month from the first planned or recorded date to the later of today and the planned finish, with a frame at today.
  The whole timeline comes in one request, so scrubbing is instant.
- **Node panel:** progress (reported, planned, AI, variance), BOQ allocations, schedule activities, Photon observations and hindrances of the node and its subtree, and the open tasks and comments on the node itself.
  Quick actions: record progress, comment, raise a task.
  Heavy editing (BOQ, schedule) stays in the grids; the 3D space is a navigator and reader.

## 19. Dashboards and home screens

Each role lands on its own home screen.
Widgets are defined as configuration (ADR 0023): a catalogue per screen in `packages/shared/src/widgets.ts`, and a home layout per company (a setting) that orders them and hides some.
Widgets the layout leaves out of its order follow in catalogue order, so a new widget appears without a layout change.
A widget showing sensitive money names its tag, and roles without the tag never get it or its figures (ADR 0019).
Vertical packs adding their own widgets, and layouts per role or per person, come later.

- **Contractor director (portfolio):** widgets `summary`, `map`, `projects`, `cash_flow`, `attention`, `approvals`, `cost_risk`, `money`, `my_tasks`.
  - Projects by status (on track, delayed, critical) with a map of sites.
    A project with a dated baseline but no value to weigh progress by shows "No value yet", in neutral grey, with a tooltip naming the first missing step and "See project setup.":
    "Add rates and quantities to the BOQ items." while no BOQ item has both; then "Assign BOQ items to locations." while no allocation carries value; then "Save a new baseline: Baseline 1 has no value." while the active baseline has no planned value.
    The API returns the step as `healthReason` (`no_priced_items`, `no_allocations`, `baseline_no_value`) with the active baseline's name; the web only turns it into words.
    One with no dated baseline shows "No plan".
    The projects tile and the map legend name these two states only when a project is in them ("0 on track · 0 delayed · 0 critical · 1 no value yet"); the pin popup gives the step under the status.
    A project card shows the project's start and finish, else the earliest planned start and latest planned finish of its activities, with the tooltip "From the schedule: no date is set on the project".
  - Top risks across projects: schedule slip (status and needs attention) and cost overrun (cost incurred to date against the budget cost of the work done, per project, worst first). Open NCRs and snags come with the quality and snag modules (shortcut 82).
  - Money position: contract value, billed, certified, receivable, retention held, received, paid to vendors, net cash.
  - Cash flow vs budget: every project's monthly cash flow (received and paid, the default actual bases) added up, cumulative, against the baselines' planned value and budget cost.
  - Approvals waiting: pending requests whose current step the caller may decide, across their projects.
  - AI-vs-reported variance alerts and overdue recovery actions, in needs attention; my tasks.
  - Projects with blocking data gaps the caller can see, in needs attention and as a "Setup incomplete" badge on the project card (ADR 0026), with the tooltip "N to fix: see project setup".
- **Project manager (project overview):** widgets `setup`, `status`, `period`, `my_tasks`, `milestones`, `hindrances`, `spatial`, `s_curve`, `cash_flow`.
  - A red "Setup incomplete" pill beside the project name while blocking data gaps the role can see are open, counted and worded as on the portfolio badge; clicking it scrolls to the project setup widget.
  - Project setup: the open data gaps the role can see, grouped by the area where each is fixed, with a link to fix each (ADR 0026).
    Above them, coloured counts: red for blocking gaps with the actions they stop ("4 to fix before BOQ approval and running bills"), amber for warnings, green for passed checks, and a bar of how many of the visible gap rules that apply to the project passed.
    The passed rules close the list, each with its passed text ("Every BOQ item has a rate"), so the counts add up to the total.
    The widget hides once nothing is missing.
  - Physical S-curve (plan, target, achieved) and financial S-curve (baseline, actual, forecast).
    The target line joins each period's achieved-before-it plus its targets, at the period's end.
  - Spatial viewer thumbnail, latest photos and AI observations.
  - Current period target vs achieved; milestones with planned, projected and reached dates from the schedule forecast; hindrances (open recovery actions for the hindrance reason); my tasks on this project only.
  - Open NCRs and snags come with the quality and snag modules (shortcut 82).
- **Site engineer:** today's work list for assigned locations, pending inspections, my tasks.
- **Vendor:** my orders, my progress to report, my snags and NCRs, my bills and payment status.
- **End customer (for example a developer):**
  - Overall progress and S-curve for their project only.
  - Photo timeline of the same views over time.
  - Monthly reports, plus bills and drawings waiting for their approval.
  - Cost, budget and margin data is never shown.

All dashboard figures come from the same records and period snapshots as reports, so numbers always match: each widget reads what its report reads (approval lists, the cash flow report, the BOQ, period reviews, the schedule forecast), and API tests compare them.

## 20. Metadata framework: Excel and grid editor

One entity definition drives three features.

### 20.1 Entity definition

For each bulk-editable entity (BOQ items, allocations, activities, measurements, location nodes, parties, users, and so on), in `packages/shared/src/entities` (ADR 0021):

- Fields: key, label (with label keys), type, unit, required, allowed values (fixed, or from the vertical pack), validation rules.
- Each field's source: entered by people, computed from other fields, or maintained by the system. Only entered fields are imported.
- References to other entities by their business key (an allocation names its item and location by code), so a sheet needs no ids.
- Business key used for matching existing rows (for example item code, WBS code, node code); several fields can form one key.
- Computed fields with their formula, defined in metadata (for example amount = quantity x rate, or quantity = L x B x H x N).
- Field sensitivity tags for permission checks (ADR 0019): the response records of an entity take their tags from its definition.
- Vertical packs and tenants can add custom fields, stored where the entity keeps extra attributes (location nodes: their attributes).

Defined so far: BOQ item, allocation, activity, location node and party.

### 20.2 Excel import

One import engine serves every entity with an import adapter (ADR 0021): BOQ items, allocations, activities, location nodes and parties.
Files are Excel workbooks, and schedule files (MS Project and Primavera P6) for activities (section 11).
The grid editor (20.4) is not built yet (shortcut 87).

1. Download a generated template (the columns the role may fill, a guidance row, drop-downs of allowed values), or upload any file.
   The file is kept in object storage with its import batch.
2. Match columns: the header row and sheet are found automatically; columns match fields by label and alias, or by the person's saved mapping for the entity, which every check updates.
3. Validation preview with per-row and per-cell errors: cell values against the definition, then the entity's own rules across rows (a parent must exist, a type must fit under its parent's).
   Dates may be real dates or text, numeric text read by the project's date order.
   An entity may also put rows into the form it stores before they are compared (predecessors in one order, a finish from a duration), and warn about the batch without stopping a row.
4. Dry-run summary: rows to create, update (only the changed cells), skip (nothing changes) or not import (errors).
5. Confirm: the rows are planned again against the records as they are now and saved in one transaction; rows with errors are not imported.
   Files with more than 1,000 data rows are checked and saved as background jobs, and the screen follows their status.
6. Import log kept per project (and for company records such as parties): each batch records what every row did and, for updates, the values before.
   A whole batch can be reverted: created records are deleted, updated ones get their values back and removed ones (an override or rebase, section 11) come back.
   A revert is refused, with the reason, when a record it would touch was changed since, a record it updated was deleted since, or its records are used downstream (a location with quantities assigned, a party named on a contract).
   A created record counts as changed when any of its input fields differs from what the commit left in it (read back once the batch was written, so values the system derived then, such as a duration or a parent, count as the batch's own); it would be deleted with someone's work in it.
   Its system and computed fields (work linked since, quantities done, amounts) never block.
   A created record deleted since is skipped, not refused: the revert would delete it anyway, and refusing would leave the batch impossible to revert, since a deleted record cannot come back.
   A later batch that changed the records counts as a change too: batches revert newest first.

A derived batch runs tables the system built (a project import's locations, BOQ items and activities) through the same steps: its tables are kept in object storage as the batch's file, its mapping is preset and never saved as the person's, and its dry run and confirm run straight away, whatever the size, because its caller is a background job already.
It shows in the import log and reverts like any batch; its file format is never offered for uploads.

Matching by business key makes re-uploads update rather than duplicate.
Importing needs the create action on the entity's module, and rows that change existing records need edit too.
A role without a field's sensitivity tag neither sees nor writes the field: such columns are ignored, with a warning.

### 20.3 Excel export

- Exports any list view with current filters: the screen's search and its own filters.
- Respects field visibility; hidden fields never appear in a file, not even as empty columns.
- Exports are recorded in the audit trail, with the filters, the number of rows and the columns.
- Exporting needs the export action on the entity's module; downloading a template needs create, as importing does.

### 20.4 Grid editor

- In-browser, Excel-like editing of the same entities.
- Same validation, computed fields and permissions as import.
- Paste from Excel goes through the same validation preview.
- No free-form formulas; only metadata-defined computed fields, to keep data auditable.
- Each row has a version.
  If two users edit the same row, the later save gets a conflict prompt instead of silently overwriting.
- Saves are batched and audited; a batch can be undone.
- Large grids render only visible rows so 10,000-row BOQs stay responsive.

### 20.5 Project import and data gaps

A project import builds a whole project from one schedule file on top of the import engine (`adr/0026-project-import-and-data-gaps.md`).

1. The file is converted into a schedule document; a file with several projects asks which one.
2. Each outline level, or a branch of it, gets an outline role: BOQ group, BOQ item, sub-item, location, or activity only.
   Roles are proposed from the outline, WBS, activity codes and task names, using only the vertical pack's location words; the user can change a level and override a branch.
   Defaults: a floor range in a task name goes to the lower floor; a BOQ item with no tower in its branch goes to the project's root location (shortcut 93).
3. The preview shows the location tree, draft BOQ items (codes from the outline, names only), activities and links, and the issues found: duplicate names, near-duplicate locations and typos, lines that look like BOQ-only lines.
   Issues are shown for the user to resolve, never fixed silently: each says what the import does with the lines (a likely typo is placed at the location it most likely means), and the file itself is never changed.
4. Commit creates the project, sets the calendar from the file, and imports locations, BOQ items (draft) and activities as ordinary import batches, in that order, each with its own entry in the import log.
   No allocation is created without a quantity; activities keep their intended links as pending linked work.
   The file's calendar becomes the project's schedule calendar: a company calendar with the same working days and holidays is reused, else it is added to the company's calendars.
   Baseline 1 takes the file's baseline dates, or the planned dates when the file has no baseline.
   The commit is all or nothing: when a step fails (a batch with rows that cannot be imported), the new project is deleted with everything in it, and the import shows the reason and the rows; it can be committed again.
5. Reverting the project import removes baseline 1, reverts its batches in reverse order and archives the project when nothing else was added to it; otherwise it is refused with the reason.
   It is all or nothing: when a batch refuses (a draft BOQ item given a rate since, an activity's dates changed, a location renamed), nothing is reverted and the reason names the record.
   Changes to the project itself (its customer, calendar or settings) do not block it: the project is archived, not deleted, so they stay on it for the record.
   An **archived project** is kept only for the record: it is left out of the project list, the project picker, the portfolio, its counts, map and attention list, nothing in it can change, and its code stays reserved.
   A direct link to it still opens and says it is archived, and an admin may delete it from there.
6. Baseline 1 of an imported project holds dates only: its activities are not linked to work with quantities and rates yet, so it plans no value and the planned S-curve stays empty until a baseline is frozen with linked, priced work.

A BOQ Excel imported afterwards fills unit, quantity and rate on the draft items (BOQ pairing, shortcut 91):

- Rows match draft items by code first.
  When codes differ, the dry run proposes pairs by name similarity, top down, each with a score and its reasons; repeated names ("upto 1.5 m depth" under several items) go to the draft under the paired parent, and a pair never crosses groups already paired with others.
  A tie is not proposed: the user chooses.
- The user confirms or changes the pairs; the confirmed pairs are saved on the batch and the file is checked again, so the rows show as updates of their drafts.
- A paired draft keeps its code (activities name it by that code) and its name; it takes the row's unit, quantity, rate and quantities per location, and the row's text becomes its description unless the draft's says more. Its first quantity starts its budget quantity, as for a new item.
- Rows left unpaired become new items; drafts left unpaired stay drafts with their gaps.
- Reverting the batch brings the drafts back as the project import made them.

**Data gaps.**
A project may stay incomplete; what is missing is shown, not hidden in totals.

- Each gap rule says what counts as missing, its severity, the areas it affects, the actions it blocks and the screen where it is fixed.
- Gaps are worked out from the live data every time and never stored.
- Blocking gaps stop only the actions where wrong data would cause harm: BOQ submit for approval, bill create and submit, progress record and baseline save.
  The server refuses them with the list of blocking gaps; screens disable the buttons and say why.
- Warning gaps stop nothing: the affected pages show a banner, and money totals are marked partial while money gaps are open.
- A role that cannot see a money field is not shown gaps about it.
- The rules: BOQ items with no rate, no quantity or no unit, no customer on the upstream contract (blocking); activities with pending linked work, no baseline, active baseline with no value, calendar with no holidays, leaf locations with no allocations (warnings).
- Active baseline with no value (`baseline_no_value`, warning, on the schedule): the active baseline's dated activities carry no planned value while the project's allocations carry value, as when baseline 1 of an imported project was frozen before the work was priced and assigned.
  It reads "Baseline 1 has no value" with the baseline's own name, and its fix is to save a new baseline on the schedule page.
  It does not apply until the project has a plan (an active baseline with dated activities) and allocated value, so a project still missing rates or allocations sees those gaps, not this one as well; project status reads the same facts and gives the same step (reason `baseline_no_value`).
- A rule that does not apply to a project yet is neither open nor passed: the project setup widget leaves it out of its passed checks and its total, so a check only reads as passed when it is really true.
- Each project's home shows its gaps grouped by area with links to fix them, and the portfolio marks projects with blocking gaps.
- An open gap does not create a task yet (shortcut 90).

## 21. Integration layer

- The core exposes a **public API** and publishes **domain events** (for example `ProgressEntryRecorded`, `ActivityUpdated`, `BillApproved`).
- **Adapters** sit outside the core.
  They read and write only through the public API and subscribe to events.
  They never access the core database and contain no business rules.
- Each adapter owns:
  - an external ID mapping table (external ID to core ID),
  - its sync state (last sync time, cursors),
  - its error log and retry queue.
- **Field ownership** is declared per integration.
  Example for Primavera: Primavera owns planned dates and dependencies; the core owns actual dates and progress.
  The adapter only writes fields it owns, which prevents silent overwrites in two-way sync.
- v1 adapters: MS Project (MPP/XML) and Primavera P6 (XER/XML) import (through the schedule converter, ADR 0025; sync back is shortcut 94), Photon observations, Excel (internal, through the metadata framework).
- A new external system means a new adapter, with no core change.
- Each adapter calls the public API with its own **API key**, which admins create and revoke under Company settings, Integrations.
  The key is shown once at creation; only its hash is stored.
  The list shows each key's name, prefix, creation date, last use (recorded at most once a minute) and revocation date.

## 22. Photon observation contract

Cognecto defines this contract; Photon produces data in this format.

### 22.1 Reference data we publish to Photon

- Location nodes with IDs, paths, node types and geometry.
- Allocations with IDs, item categories and stage lists.
- Camera and capture-device registry linked to nodes, with view zones.

### 22.2 Observation fields

| Group | Fields |
|---|---|
| Identity | observation ID, idempotency key, Photon job ID |
| Where | location node ID, optional linear range, optional zone geometry, capture device ID, optional frame position (GPS latitude, longitude and accuracy) |
| What | allocation ID, activity ID, or both (at least one), detected stage (the last stage fully reached, from the allocation's stage list), estimated percent of the allocation (of the activity when only an activity is given) or, with "percent of range", of the observed range (100 done, 0 not done), optional estimated quantity and unit |
| Trust | confidence (0-1), model name, model version |
| Time | captured at, processed at |
| Evidence | frame, mask and render references (URLs or uploaded files), optional bounding regions |
| Notes | free-text explanation from the model, optional |

### 22.3 Rules

- Photon pushes observations to the public API (`POST /api/v1/observations`) with an API key; resends with the same idempotency key are ignored and return the stored observation.
  Reusing a key for a different observation is an error, never an overwrite (see `adr/0006-photon-observation-api.md`).
- An observation never changes reported progress by itself.
- Observations above a confidence threshold show as AI estimate; below it they go to a review queue.
- An engineer accepts (creates a progress entry with source "AI accepted") or rejects with a reason.
  Accepting brings the allocation's cumulative progress to the AI estimate, which may be a correction downwards.
  Accepting a range observation (a percent of the observed range on linear work) adds coverage over the range when the AI sees it done and removes it, as a range correction, when it does not (8.2, ADR 0006 revision 2).
  Rejections are returned to Photon as feedback for model improvement (`GET /api/v1/observations/feedback`).
- Observations referencing unknown IDs are rejected with a clear error, not stored.
  An allocation given with an activity must be linked to that activity.
- An observation of an activity alone is not an AI estimate and cannot be accepted, since progress is recorded on allocations; it can be rejected (shortcut 67).

## 23. Audit and history

- Every create, update, status change, approval, import, export and integration write is recorded: who, when, what changed (before and after), source (UI, grid, import, adapter, AI).
- Line-item history (as in RDash) is a filtered view of this audit trail.
- Audit records are append-only.

## 24. Out of scope for v1

- Offline mobile application.
- O&M workflows beyond the asset register.
- Multi-tenant login for one identity.
- Resource loading and manpower planning.
- Verticals other than buildings and roads.
- Accounting system integrations (to be prioritised after v1).
- Free-form AI chat over project data (deterministic reports first).

## 25. Open questions

1. Which accounting systems do target contractors use (Tally, SAP, Zoho, other), and is integration needed in v1?
2. Should vendors and customers get their own portal views in v1, or only email/WhatsApp links (as RDash does for RFQ bids)?
3. Which languages besides English are needed for site users?
4. Are WhatsApp notifications required in v1, given the provider setup and cost?
5. What capture sources will Photon use on the first sites: fixed cameras, drones, phone photos, or all three?
6. Which coordinate reference system and survey formats do the first road customers use?
7. Who are the pilot customers for buildings and for roads, and what do they need first?
8. For "sub-items", do customers mean a scope breakdown (billed per sub-item), a rate analysis (internal cost), or both? This draft supports both.
9. Answered (backlog C3): the default "actual" in cash flow is received for inflow and paid for outflow; billed, certified, committed and invoiced stay selectable.
10. Weekly or monthly as the default review period, and which close day?
11. Answered (backlog C2): work may run ahead of a submitted variation, flagged, but is never billed before approval.
12. What is the default back-to-back basis for subcontractor bills: reported, measured or certified quantity?
13. Do pilot customers already use a cost code structure (for example from their accounting system) that the default tree should follow?
