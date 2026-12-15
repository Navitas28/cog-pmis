---
id: "33"
title: Table, full screen and shareable link
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the table gives the scene's figures in words, full screen works, and a copied address opens the same view.

## Role

The admin or project manager from [step 32](32-time-slider.md); a second browser tab or profile for the link.

## Actions

1. Click the table button ("Table") at the top right, or press T.
2. Click a column header to sort; click a row to select its location.
3. Click the full screen button ("Full screen"), or press F.
4. Press Esc a few times.
5. Choose a floor, a colour mode, a date on the slider, a camera view and "Explode".
6. Copy the browser address and open it in another tab or profile.
7. Use the browser's Back button a few times.

## What you should see

- The table lists every location with "Name", "Reported", "Planned", "Variance" and "AI", captioned "As of <date>" for the slider's date.
- Full screen hides the app menu; the button then reads "Leave full screen".
- Each Esc steps back one level: out of full screen, out of isolation, from a selection to its parent, then the table closes.
- The copied address opens on the same floor, colour mode, date, camera view and explode.

## Checks

- The table's figures match the panel and the labels for the same date.
- Browser Back steps through modes, views and selections, but dragging the slider does not fill the history.

## Why

"mode" or "view" may be missing from the address: the defaults ("Progress", "3D Iso", today) are left out to keep links short.
The table is there so colour is never the only signal, for anyone who cannot rely on colour and for screen readers ([domain model 18.2](../../domain-model.md#182-3d-space)).

## Known gaps

- Shortcut 105: the "AI" column is the latest AI estimate at every date ([shortcuts](../../shortcuts.md)).
