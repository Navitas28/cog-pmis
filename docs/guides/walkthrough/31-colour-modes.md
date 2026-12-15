---
id: "31"
title: Colour modes
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the four colour modes colour the same floors by four different questions, each with its own legend.

## Role

The admin or project manager from [step 30](30-act-from-panel.md).

## Actions

1. In the colour switch at the top left, click "Progress", "Variance", "Schedule" and "AI vs reported" in turn.
2. Read the legend under the switch each time.
3. Hover a mode to read its hint.

## What you should see

- "Progress": the progress scale from [step 28](28-read-the-scene.md).
- "Variance": "Ahead of plan by 2.5+ pts" (green), "On plan" (lavender), "2.5-5 pts behind plan" (pale amber), "More than 5 pts behind plan" (amber) and "No work".
- "Schedule": "Not started", "On track", "Delayed (5+ pts behind)", "Done" and "No work".
- "AI vs reported": "Reported and AI within 5 pts", "Reported and AI differ by 5+ pts", "Reported and AI differ by 10+ pts" and "No AI estimate", with the note "AI marked where it differs from reported by 10 pts or more".
- Floors without an AI observation show as "No AI estimate".

## Checks

- The legend changes with the mode, and the floors' colours follow it.
- The thresholds in the legend follow Company settings: change the delayed threshold or the AI variance threshold and the words change.
- The mode is kept in the address (`mode=`), except "Progress", the default.

## Why

The modes use the same scales and thresholds as the other screens ([domain model 18.2](../../domain-model.md#182-3d-space), "Colour modes").
Colour is never the only signal: labels and the table ([step 33](33-table-full-screen-link.md)) carry the same figures.

## Known gaps

- Shortcut 105: the AI estimate is always the latest one, not the one known at the slider's date ([shortcuts](../../shortcuts.md)).
