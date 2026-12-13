# Help module plan

Status: planned, not started.
Written down now so the decisions are not lost; other work comes first (`roadmap.md`, `backlog-shortcuts.md`).

## Purpose and audience

- The audience is internal testers only, always.
  Customer users never see the guides, the Help menu or anything else in this plan.
- English only.
  The guides are not translated and do not go through the label helper; they name screens and menus as a building company sees them by default.
- The goal is that a tester who has never seen the product can run the full customer flow on a fresh company, know what they should see at each step, and report what is wrong, without a developer next to them.

## Phase 1 - Guides in the repository

Markdown in git under `docs/guides/`, reviewed like code and later rendered by the app (Phase 2).

### Files

- `docs/guides/walkthrough.md` - the customer walkthrough on a fresh company, one section per step.
- `docs/guides/director.md`, `docs/guides/project-manager.md`, `docs/guides/site-engineer.md` - role guides: what each role does day to day, which screens it uses and what it may and may not do.
- `docs/guides/known-gaps.md` - the gaps a tester will hit, each with its shortcut number and a link to `docs/shortcuts.md`, so a known gap is not reported as a bug.

### Shape of a walkthrough step

Every step has the same parts, in this order:

- **Goal** - what the step proves, in one sentence.
- **Role** - who does it, and how to sign in as them.
- **Actions** - numbered clicks and entries, with the exact menu and button names.
- **What you should see** - the expected screen state after the actions.
- **Checks** - what to compare or verify (totals, statuses, who can and cannot do what).
- **Why** - a short note on why the product works this way, so a tester can tell a design choice from a bug.
- **Known gaps** - limits of this step, by shortcut number.

### Walkthrough steps

As tested on a fresh company.
Menu and button names match the screens in December 2026; check them again when the guide is written.

- **0 - Tester setup and phone sign-in.**
  A company made with `npm run tenant:create` (Phase 3 replaces this), the tester's phone number on a user, "Send code" and the one-time code, and the admin fallback "Company admin? Use email and password".
- **1-2 - Director first look at an empty company.**
  The Portfolio home with no projects and its empty states, then Company settings and its sections (General, Users, Roles, Parties, Integrations, Approvals, Home screens, Progress stages) before any project exists.
- **3 - Create a building project.**
  "New project" on the Portfolio, Building chosen; what the vertical choice decides.
- **4 - Location tree and Duplicate floors.**
  Site > Building > Tower > Floor in Locations; "Duplicate" on a floor copies it N times.
- **5 - BOQ Excel import wizard.**
  BOQ, Excel menu, "Import BOQ items" with `docs/samples/sample-building-boq.xlsx`: column matching, the check of every row before saving, and the Import log with revert.
- **6 - Assign quantities to locations.**
  Allowed before the BOQ is approved; approval fixes the money (quantities and rates), not where the work is.
- **6b - BOQ item categories and stage lists.**
  The category column of the BOQ picks an item's stages; Company settings > Progress stages lists every category with its stages and weights.
- **7 - Schedule import.**
  "Import schedule" (Excel or MS Project XML), the import warnings, linking work, "Freeze baseline", and why delays, critical activities and slack show the way they do.
- **8 - Progress.**
  "Record progress" by stage or by quantity, with photos; progress is never overwritten, every update is a new entry.
- **9 - API key and a camera observation.**
  Company settings > Integrations, "Create key"; post one observation with it; the AI observations review queue; accept, or reject with a reason.
- **10 - People and BOQ approval.**
  Company settings > Users, "Add user" with a role; "Submit for approval" on the BOQ; someone else approves, because nobody approves their own submission.
- **11 - Measurement book.**
  A measurement with Nos, Entry (dimensions or a quantity) and deduction rows (negative Nos); "Submit for checking"; why it counts as measured only once someone else approves it.
- **12 - Running bill.**
  Payment terms, "New bill" and its claims, approval, "Record certification" with a short reason, "Record receipt".
- **13 - Variation after confirmation.**
  Editing a confirmed quantity offers "Raise variation"; original and current quantity after approval.
- **14 - Monthly period.**
  Targets, the review of items behind target with reasons and recovery actions, closing the period, and the customer and internal reports.
- **15 - Comments, mentions, tasks and notifications.**
  A comment with an @ mention, "Make task", the bell, and the email in Mailpit (http://localhost:8035 locally).
- **16 - Road project.**
  Chainage, "Split by length", layers, sides, progress over a chainage range and the map.

### Not wanted

- One end-to-end test per guide step.
  The e2e suite already covers the flows; the guides are for people.
- A CLAUDE.md rule tying guides to flows.
  Guides are kept current when a tester finds them wrong, not by a rule on every change.

## Phase 2 - Help module in the app

- **Tester-only visibility.**
  Only testers see Help; customer users never do, and the API refuses guide and checklist requests from anyone else.
  Decide between an identity flag (a person is a tester in every company) and a permission on a role (tenant data, ADR 0019), and record it in an ADR.
- **Sidebar Help with search** across all guides.
- **Contextual `?` on each page**, opening the guide section for that page.
  The mapping from routes to guide sections lives in one place, so a renamed section breaks in one file.
- **Sample files downloadable** from the guide that uses them (`docs/samples`).
- **Test checklist**: the walkthrough steps as a checklist with progress per tester, stored per company (tenant-scoped like every other table), and a test-lead view of every tester's progress.
- **Open choice: content serving.**
  Bundle the Markdown into the web build (simple, versioned with the screens) or serve it from the API (can be restricted to testers on the server, updated without a web build).

## Phase 3 - Self-serve instead of developer-only steps

- **Company onboarding in the app** for a platform admin, sharing its logic with `npm run tenant:create` (`apps/api/src/db/create-tenant.ts`), so both paths make the same company.
  The platform admin is not a tenant role; it needs its own ADR, and every action it takes is audited.
- **"Send a test observation"** in Company settings > Integrations, through the same ingest path as the public API: the `observationInput` contract, with `capturedAt` required.
  Demo companies already have `POST projects/:projectId/observations/sample` ("Simulate Photon"); this one works in any company a tester uses.
- **"Report a problem"** from any page: the route, the guide step, the tester's role, a text and a screenshot (stored through object storage).
  Reports are kept in the app with an open or fixed status; nothing is sent outside the product.

## Open questions

Settle these when the work starts:

- Tester flag design: identity flag or role permission (Phase 2).
- Platform admin design: how it signs in, what it may do, and how it is kept apart from tenant roles (Phase 3).
- Content serving: bundled in the web build or served from the API (Phase 2).
- Where problem reports go: proposed in-app only (Phase 3).
