---
id: "00"
title: Short title of the step
track: walkthrough
routes:
  - /projects/$projectId/boq
---

<!--
Copy this file to docs/guides/walkthrough/<id>-<slug>.md (ADR 0029).
Rules:
- One full sentence per line. No em dash characters; use a plain dash.
- English only. Name screens, menus and buttons exactly as a building company sees them by default, in double quotes.
- Read the screen texts from the code (apps/web/src) or the running app, never from memory.
- Link to ADRs, docs/domain-model.md and docs/demo-script.md for facts and rules; do not copy them.
- Never use, name or quote customer files (docs/samples is for those, and is gitignored); a guide uses only the invented files in docs/guides/files.
- The id is permanent once published. Never renumber.
- routes: the web route paths whose "?" opens this step, exactly as written in apps/web/src/router.tsx.
Delete this comment in the real file.
-->

## Goal

What this step proves, in one sentence.

## Role

Who does it, and how to sign in as them.

## Actions

1. Open "Menu" > "Screen".
2. Click "Button".

## What you should see

The expected screen state after the actions.

## Checks

- What to compare or verify: totals, statuses, who can and cannot do what.

## Why

A short note on why the product works this way, so a tester can tell a design choice from a bug.

## Known gaps

- Shortcut NN: what the tester will hit ([shortcuts](../../shortcuts.md)).
