# ADR 0029 - Help guides: one file per step, served by the API

Date: 2026-12-15. Status: accepted.

## Context

The help module shows Markdown guides from `docs/guides/` to testers (ADR 0028).
The guides are written by several people and agents in parallel, linked from a contextual `?` on each page, and turned into a checklist with progress per tester.
Two choices are expensive to change once checklist progress is stored and routes point at sections: how a guide section is identified, and who serves the content.

## Decision

- **One file per walkthrough step.** The walkthrough is a folder, `docs/guides/walkthrough/`, with one file per step named `<id>-<slug>.md`, for example `05-boq-import.md`.
  Role guides and known gaps stay single files (`docs/guides/director.md`, `project-manager.md`, `site-engineer.md`, `known-gaps.md`).
  `docs/guides/README.md` lists every guide in reading order.
- **Front matter carries the identity.** Each step file starts with YAML front matter: `id` (the stable step key, for example `05`, `06b`, `21`), `title`, `track` (`walkthrough`, `project-import` or `3d-space`) and `routes` (the web routes whose `?` opens this step).
  The `id` is stored in checklist progress, so it never changes once published; a step is retired by deleting its file, not by renumbering others.
  The body uses the fixed sections of the plan, as level-two headings in this order: Goal, Role, Actions, What you should see, Checks, Why, Known gaps.
  `docs/guides/_template.md` is the starting point for every step.
- **The API serves the guides.** The API reads `docs/guides/` at startup, validates every file (front matter, the fixed headings, unique ids) and refuses to start on an invalid guide, so a broken guide fails in tests, not in front of a tester.
  A web unit test checks that every `routes` entry is a path in `apps/web/src/router.tsx`, so a renamed route breaks the build.
  Routes are written without a trailing slash (`/projects/$projectId` for the project overview), and the test normalises index routes the same way.
  Several steps may name the same route; the `?` on that page then lists those steps in id order.
  Endpoints return the guide list, one guide as Markdown, a search over all guides, and the route-to-step map built from the `routes` fields.
  All of them are behind the test-company guard (ADR 0028).
  The web renders the Markdown; it holds no guide content.
- **Sample files by allow-list.** The API serves only files named in an allow-list in code (`apps/api/src/help/samples.ts`), from the `files/` folder inside the guides folder (`docs/guides/files/`).
  The samples live with the guides so that one folder ships both: a deployment copies the guides folder and sets `GUIDES_DIR`, and the guides never name a file the API cannot serve.
  The end-to-end tests read the same files.
  A download is matched against the listed names exactly and never joined into a path, so no name can reach another file.
  Real customer files stay in `docs/samples/` (gitignored) and are never on the list.

## Alternatives rejected

- **One `walkthrough.md`.** Parallel writers would conflict on one file, and headings make weak keys for stored progress and contextual links.
- **Markdown bundled into the web build.** Simple, but every customer would download the guides with the app, and a guide fix would need a web build.
- **A route-to-step map in a separate file.** It drifts from the guides; keeping `routes` in each step's front matter means a step and its pages change together.

## Consequences

- The API serves guides only when it ships with `docs/guides/`, which holds the allowed sample files in `files/`; the folder is configurable with `GUIDES_DIR` for deployments that place it elsewhere, as a built API outside the repo must.
- A deployment with no guides folder at all (no `GUIDES_DIR` and no `docs/guides/` in a repo around the API) still starts: the API logs a warning and serves an empty library, where the guide, search, route, sample and checklist lists are empty and any one guide, sample or step answers 404.
  A `GUIDES_DIR` that is set but missing, or a guides folder with an invalid guide, still stops the start, so a broken guide keeps failing tests and CI.
- Adding a step is one file from the template; the API's startup check tells the writer what is wrong.
- Step ids are permanent once a tester has progress on them.
