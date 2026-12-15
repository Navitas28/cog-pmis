---
id: "32"
title: Time slider and replay
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the time slider replays planned against achieved month by month, and that work stops at today while the plan goes on.

## Role

The admin or project manager from [step 31](31-colour-modes.md), with "Progress" chosen and nothing selected.

## Actions

1. Press the play button at the left of the slider at the bottom (or Space).
2. Press it again to pause.
3. Press the left and right arrow keys to step a month back or on.
4. Drag the slider past today, then back to today.

## What you should see

- The building fills month by month, and "Achieved", "Planned" and "Gap" beside the slider follow it.
- The month beside the play button follows the slider; at today it says "Today" under it.
- Past today the slider is hatched and says "Plan only", and the legend notes "After today the plan moves; work done stays as of today".
- With a floor selected, the figures beside the slider are that floor's.

## Checks

- Work recorded today ([step 30](30-act-from-panel.md)) appears only once the slider reaches today.
- The address gains `at=` while the slider is away from today, and loses it at today.

## Why

The timeline has one frame at each month end from the first planned or recorded date to the later of today and the planned finish, plus today ([glossary](../../domain-model.md#3-glossary), "Model timeline").
Work done cannot be in the future, so after today only the plan moves.
The whole timeline comes in one request, so dragging is instant.

## Known gaps

- Shortcut 105: the AI estimate is not replayed by date ([shortcuts](../../shortcuts.md)).
- Open polish from the build: the panel's "Planned" tile stays at today while the slider moves ([finish plan](../../plans/3d-space-phase-a-finish.md), end).
