# Known gaps

What a tester will hit on purpose: each line is a deliberate shortcut of the first model, not a bug.
Report it only when the product behaves differently from what the line says.
The number links to the list of [shortcuts](../shortcuts.md), which also says what the proper solution is; [backlog](../backlog-shortcuts.md) holds the plan to pay them back.
The steps are the walkthrough steps whose "Known gaps" section names it.
This list is collected from those sections; when a step gains or loses a gap, update it here too.

## Setup and people

- [Shortcut 68](../shortcuts.md): there is no sign-up screen: a company and its first admin are made from the command line, a person added under "Users" is not told, and nobody can change a name, phone or email or set or reset an admin password on screen (steps [00](walkthrough/00-tester-setup.md), [01](walkthrough/01-empty-company.md), [10](walkthrough/10-people-and-boq-approval.md), [17](walkthrough/17-fresh-company-and-project-manager.md)).
- [Shortcut 69](../shortcuts.md): a role cannot be limited to part of the location tree, such as one tower, nor a person to their own party's records (steps [04](walkthrough/04-locations.md), [10](walkthrough/10-people-and-boq-approval.md)).
- [Shortcut 76](../shortcuts.md): "Parties" is a read-only list: a customer comes from a new customer on a project or an Excel import, and its details cannot be edited on screen (steps [01](walkthrough/01-empty-company.md), [03](walkthrough/03-create-building-project.md)).
- [Shortcut 112](../shortcuts.md): there is no site engineer home screen with a work list; the site engineer lands on the Portfolio ([site engineer](site-engineer.md)).
- [Shortcut 82](../shortcuts.md): the director's risks on the Portfolio show schedule slip and cost overrun only, with no quality or snag risks (step [01](walkthrough/01-empty-company.md)).

## BOQ

- [Shortcut 77](../shortcuts.md): a checked import that was never confirmed stays in the import log for ever, and can be confirmed only from the wizard that checked it (step [05](walkthrough/05-boq-import.md)).
- [Shortcut 78](../shortcuts.md): after each change the BOQ screen loads the whole BOQ again, which is slow on a very large BOQ (step [06](walkthrough/06-assign-quantities.md)).
- [Shortcut 85](../shortcuts.md): a BOQ import adds and updates items but never removes items missing from the file, and an allocation import sets plain quantities only, with no layer, chainage or side, and not into a confirmed BOQ (steps [05](walkthrough/05-boq-import.md), [06](walkthrough/06-assign-quantities.md), [16](walkthrough/16-road-project.md)).
- [Shortcut 87](../shortcuts.md): there is no grid editor for bulk changes: export, edit and import again (steps [04](walkthrough/04-locations.md), [05](walkthrough/05-boq-import.md)).
- [Shortcut 91](../shortcuts.md): pairing a contract BOQ with draft items is one row to one draft, by code, then by name, then by hand; units, quantities and locations are not used, and pairings are not remembered (step [20](walkthrough/20-boq-import-with-pairing.md)).

## Schedule and import

- [Shortcut 55](../shortcuts.md): activities with no linked work never get actual dates from the screen, so they keep being projected from today (steps [07](walkthrough/07-schedule-import.md), [08](walkthrough/08-progress.md)).
- [Shortcut 56](../shortcuts.md): the only constraint is "start no earlier than" the planned start, so slack is never negative (step [07](walkthrough/07-schedule-import.md)).
- [Shortcut 57](../shortcuts.md): one working calendar per project, and lags are always working days (step [07](walkthrough/07-schedule-import.md)).
- [Shortcut 58](../shortcuts.md): a start-to-start link from a summary waits for the latest start under it (step [07](walkthrough/07-schedule-import.md)).
- [Shortcut 65](../shortcuts.md): cost loading spreads value over calendar days, so Sundays and holidays carry planned value (step [07](walkthrough/07-schedule-import.md)).
- [Shortcut 66](../shortcuts.md): link weights are set on screen only, and MS Project work contours are not read (step [07](walkthrough/07-schedule-import.md)).
- [Shortcut 83](../shortcuts.md): milestones are inferred: the import keeps no milestone flag, so any one-day activity with no linked work counts as one (steps [07](walkthrough/07-schedule-import.md), [19](walkthrough/19-project-setup-and-data-gaps.md), [22](walkthrough/22-schedule-reimport-and-other-formats.md)).
- [Shortcut 86](../shortcuts.md): durations are read in calendar days, lags in working days of the file's calendar, and an MS Project file with custom WBS codes that are not dotted imports flat (steps [07](walkthrough/07-schedule-import.md), [18](walkthrough/18-new-project-from-a-schedule-file.md), [22](walkthrough/22-schedule-reimport-and-other-formats.md)).
- [Shortcut 90](../shortcuts.md): an open data gap, such as a contract with no customer or locations with no allocations, never creates a task or a reminder (steps [03](walkthrough/03-create-building-project.md), [04](walkthrough/04-locations.md), [19](walkthrough/19-project-setup-and-data-gaps.md)).
- [Shortcut 92](../shortcuts.md): the outline import gives one role per level with branch overrides, finds locations only by the English words of the vertical pack, and has no per-line typo choice (step [18](walkthrough/18-new-project-from-a-schedule-file.md)).
- [Shortcut 93](../shortcuts.md): a task named for a floor range links to the lower floor only, and a BOQ item with no tower in its branch sits at the project root (steps [18](walkthrough/18-new-project-from-a-schedule-file.md), [21](walkthrough/21-allocation-links-pending-work.md)).
- [Shortcut 94](../shortcuts.md): nothing is written back to MS Project or Primavera (steps [07](walkthrough/07-schedule-import.md), [22](walkthrough/22-schedule-reimport-and-other-formats.md)).
- [Shortcut 95](../shortcuts.md): one project per import from a multi-project file; P6 user baselines, steps, expenses and resource rates are not imported (steps [18](walkthrough/18-new-project-from-a-schedule-file.md), [22](walkthrough/22-schedule-reimport-and-other-formats.md)).
- [Shortcut 96](../shortcuts.md): the schedule converter runs on a JVM, which suits a long-running container but not a function platform (step [23](walkthrough/23-schedule-converter-down.md)).
- [Shortcut 97](../shortcuts.md): which links an allocation made by itself is known only from the audit log, and an activity whose links were all removed by hand links itself again (steps [21](walkthrough/21-allocation-links-pending-work.md), [24](walkthrough/24-clear-the-gaps-then-revert.md)).
- [Shortcut 98](../shortcuts.md): a project import's batches show as ordinary batches in the import log, and a revert keeps the archived project's code and leaves behind the customer and company calendar it added (steps [18](walkthrough/18-new-project-from-a-schedule-file.md), [24](walkthrough/24-clear-the-gaps-then-revert.md)).
- [Shortcut 99](../shortcuts.md): a reverted project keeps its calendar override, so the company settings check can name the hidden archived project (step [24](walkthrough/24-clear-the-gaps-then-revert.md)).
- [Shortcut 100](../shortcuts.md): the "Floors by tower" card shows "Add floors under a tower" when the floors sit directly under the building (steps [19](walkthrough/19-project-setup-and-data-gaps.md), [21](walkthrough/21-allocation-links-pending-work.md)).
- [Shortcut 175](../shortcuts.md): a schedule built from the BOQ does not take items added later (step [07](walkthrough/07-schedule-import.md)).
- [Shortcut 176](../shortcuts.md): the import log counts the activities an import removed but does not list them (step [07](walkthrough/07-schedule-import.md)).

Step [24](walkthrough/24-clear-the-gaps-then-revert.md) also names shortcuts 83, 86 and 90 to 100 together as the gaps of the project import track.

## Progress and AI

- [Shortcut 32](../shortcuts.md): crossing a variance threshold only flags it on screens and in the home attention list; no task or alert is made (steps [08](walkthrough/08-progress.md), [09](walkthrough/09-api-key-and-observation.md), [14](walkthrough/14-monthly-period.md)).
- [Shortcut 67](../shortcuts.md): an AI observation of an activity alone, with no allocation, can only be rejected, never accepted (step [09](walkthrough/09-api-key-and-observation.md)).
- [Shortcut 84](../shortcuts.md): hindrances on the home are the open recovery actions with the reason "Hindrance", not a hindrance register (step [14](walkthrough/14-monthly-period.md)).
- [Shortcut 89](../shortcuts.md): categories, stage lists and weights are fixed in the product for every company, "Progress stages" only shows them, and road items always use "Started" and "Completed" (steps [01](walkthrough/01-empty-company.md), [06b](walkthrough/06b-categories-and-stages.md), [08](walkthrough/08-progress.md), [16](walkthrough/16-road-project.md)).

## Approvals and billing

- [Shortcut 40](../shortcuts.md): approvals have no withdraw, hold, delegate, parallel step or escalation, and someone added to a project after a submission gets no task for the step already waiting (steps [10](walkthrough/10-people-and-boq-approval.md), [11](walkthrough/11-measurement-book.md), [12](walkthrough/12-running-bill.md), [13](walkthrough/13-variation-after-confirmation.md)).
  Approvers are told: the task comes with a notification in the app, and by email unless the email settings turn task emails off ([ADR 0022](../adr/0022-tasks-comments-notifications.md)); step [13](walkthrough/13-variation-after-confirmation.md) checks it.
- [Shortcut 45](../shortcuts.md): the variation reasons are a fixed list (step [13](walkthrough/13-variation-after-confirmation.md)).
- [Shortcut 46](../shortcuts.md): variations exist only on the customer contract, not on vendor or subcontractor contracts (step [13](walkthrough/13-variation-after-confirmation.md)).
- [Shortcut 47](../shortcuts.md): a rate change is valued over the item's whole current quantity in the contract value tiles, not only over work after its effective date (step [13](walkthrough/13-variation-after-confirmation.md)).
- [Shortcut 50](../shortcuts.md): running bills carry no tax (GST) (step [12](walkthrough/12-running-bill.md)).
- [Shortcut 52](../shortcuts.md): measurements have no photos, and a measured chainage range is not drawn on the road map (steps [11](walkthrough/11-measurement-book.md), [16](walkthrough/16-road-project.md)).
- [Shortcut 53](../shortcuts.md): item-rate bills only, and one bill open at a time per contract (step [12](walkthrough/12-running-bill.md)).

## Comments, tasks and notifications

- [Shortcut 79](../shortcuts.md): no WhatsApp: notifications go in the app and by email only (step [15](walkthrough/15-comments-tasks-notifications.md)).
- [Shortcut 80](../shortcuts.md): comments are plain text, cannot be edited or deleted, and have no attachments, replies or followers (step [15](walkthrough/15-comments-tasks-notifications.md)).
- [Shortcut 81](../shortcuts.md): overdue reminders go once a day per task, with no digest or escalation (step [15](walkthrough/15-comments-tasks-notifications.md)).

## Roads

- [Shortcut 23](../shortcuts.md): without a MapTiler key, satellite imagery falls back to Esri World Imagery (step [16](walkthrough/16-road-project.md)).

Road work also meets shortcuts 52 (measured ranges not on the map), 85 (no layer, chainage or side in an allocation import) and 89 (no road categories) above, and shortcuts 103, 104, 109 and 111 in the 3D view below.

## 3D

- [Shortcut 103](../shortcuts.md): one cross-section per road, the same along its whole length (steps [35](walkthrough/35-road-setup-and-scene.md), [36](walkthrough/36-road-tools.md)).
- [Shortcut 104](../shortcuts.md): culverts, bridges and junctions are not drawn (steps [35](walkthrough/35-road-setup-and-scene.md), [36](walkthrough/36-road-tools.md)).
- [Shortcut 105](../shortcuts.md): the AI estimate is always the latest one, not the one known at the time slider's date (steps [31](walkthrough/31-colour-modes.md), [32](walkthrough/32-time-slider.md), [33](walkthrough/33-table-full-screen-link.md)).
- [Shortcut 106](../shortcuts.md): the floor panel has no documents tab (step [29](walkthrough/29-floor-panel.md)).
- [Shortcut 107](../shortcuts.md): a floor is the smallest shape: units and zones under a floor are not drawn (steps [27](walkthrough/27-floors-and-heights.md), [28](walkthrough/28-read-the-scene.md)).
- [Shortcut 108](../shortcuts.md): shapes come only from the setup questions; no CAD drawing or BIM model can be imported (steps [25](walkthrough/25-open-3d-view.md), [26](walkthrough/26-draw-footprint.md), [27](walkthrough/27-floors-and-heights.md), [34](walkthrough/34-edit-model.md)).
- [Shortcut 109](../shortcuts.md): the 3D space is flat, so a very long road drifts slightly from its map position (step [35](walkthrough/35-road-setup-and-scene.md)).
- [Shortcut 110](../shortcuts.md): a footprint is one outer ring, so courtyards and light wells cannot be drawn (steps [26](walkthrough/26-draw-footprint.md), [34](walkthrough/34-edit-model.md)).
- [Shortcut 111](../shortcuts.md): very sharp bends can narrow or fold the road ribbons (steps [35](walkthrough/35-road-setup-and-scene.md), [36](walkthrough/36-road-tools.md)).

Open polish from the build, with no shortcut number ([finish plan](../plans/3d-space-phase-a-finish.md), end):

- Amber behind-plan outlines can make the building look busy, and in the exploded view some floor labels stay hidden by the overlap rule (step [28](walkthrough/28-read-the-scene.md)).
- The panel's "Planned" tile says "by today" and stays at today while the time slider is in the past (steps [29](walkthrough/29-floor-panel.md), [32](walkthrough/32-time-slider.md)).
- On a road in "Progress" mode the legend shows the violet progress scale while the layers draw in their own colours (step [35](walkthrough/35-road-setup-and-scene.md)).
