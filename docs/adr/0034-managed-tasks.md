# ADR 0034 - Managed tasks: an owning feature on each task, and cancelled tasks

Date: 2026-12-17.
Status: accepted.

## Context

Three features make tasks through `TasksService.create` (ADR 0022) and then keep them in step themselves: the approval engine (ADR 0011), the period review (recovery actions) and snags (ADR 0033).
Each locked its tasks against changes by hand in its own way: approval tasks by their record type, recovery actions by `period_id`, and snag tasks by a subquery that looked for a snag pointing at the task.

The snag lock failed as soon as the snag let go of a task: after a send back, the old check task no longer matched and could be reopened by hand.
The subquery also ran for every row of every task list, on columns with no index.
Snags deleted the tasks they no longer needed (an unassigned fix, a fix sent back, every task of a deleted snag), which deleted their notifications and left comments on them pointing at nothing.
And the only way to close a task was `done`, so a check that was not passed read as accepted.

## Decision

- **`tasks.managed_by`** names the feature that made the task and keeps it in step: `approval`, `period` or `snag` (`TASK_MANAGERS` in `@pmis/shared`), null for a task a person made.
  It is set once, through `NewTask.managedBy`, and never cleared, so a task stays locked after its feature lets go of it.
  `TasksService.update` and the web's `useTaskRights` read it: an approval or snag task never changes by hand; a recovery action's details change only in the period review, and its owner still closes it.
- **A third status, `cancelled`** (`TASK_STATUSES`): the task is no longer needed.
  Only the feature that owns a task cancels it; a person cannot set it (`taskUpdateInput` takes `open` or `done`) and a cancelled task cannot be reopened.
  Cancelled tasks keep their notifications and comments, are not reminded, and are left out of the open and done task lists.
- **`TasksService.finish` and `cancel`** close open tasks in the caller's transaction with a task audit entry each (`finish_task`, `cancel_task`).
  Features close their tasks only through them; approvals and snags no longer write `tasks` directly.
- **Snags cancel, never delete.** A fix task is cancelled when the snag is unassigned; on a send back the check task is cancelled and a new fix task made; deleting a snag cancels its open tasks, those made by hand on it included.

## Consequences

- Migration `0004_task_managed_by` adds the column with check constraints on `managed_by` and `status`, and fills it for existing tasks: approval tasks by record type, recovery actions by period, and snag tasks a snag points at.
  A snag check task already let go of by a send back is recognised by its title (shortcut 146).
- A task outlives its record: a deleted snag leaves its cancelled tasks on record.
  `TaskRow.entityGone` says the record is gone (a named record type that no longer resolves), and the task screens then show "Snag deleted" instead of a link to nothing.
- A new feature that makes tasks adds itself to `TASK_MANAGERS` and the check constraint.
- `TaskRow.fromSnag` is replaced by `managedBy`.
