# ADR 0010 - Tenant and project settings

Date: 2026-12-12. Status: accepted.

## Context

Thresholds, the review period and the variance reason list were constants in code or columns on `projects` (shortcuts 16, 21, 25 and 26).
Contractors need different values per company, and sometimes per project.
How settings are stored and inherited is expensive to change once tenants have configured them.

## Decision

- One typed settings model in `packages/shared/src/settings.ts`, validated by zod: AI confidence threshold, AI variance threshold, period rule (kind and close day), behind-target threshold, project status thresholds, variance reasons, and the date order for text dates in imports (`scheduleDateOrder`, read by every import of a project since backlog F1c).
- Three levels: built-in defaults in code, tenant overrides (`tenants.settings`), project overrides (`projects.settings`), both JSONB.
  An override replaces a top-level setting whole; structured settings (the period rule, the reason list) are never merged field by field.
- The effective settings are resolved on every request and must pass the whole schema, including cross-field rules (critical above delayed).
  A tenant change is refused when it would make any project's effective settings inconsistent.
  Every write locks the tenant row first, so a tenant change and a project change cannot pass their checks side by side.
  Should stored settings still be inconsistent on read (a built-in default changed under a tenant's overrides), the project override, then the tenant override, is ignored with a warning in the log rather than failing every request.
- Two ways to write a scope's overrides:
  - `PUT /settings` and `PUT /projects/:id/settings` replace the full set of overrides; a setting left out follows the level above. For API clients that own the whole set.
  - `PATCH` on the same paths takes `{ set, reset }`: `set` overrides the settings it names, `reset` lists settings that follow the level above again, and every other override stays as stored. A setting cannot be in both.
  - Both read the stored overrides under the tenant lock (and the project row lock), apply the change, and check the result whole, for the tenant and every project, inside one transaction.
- The settings screens send a patch with only what the user changed (a setting set to a new value, or a setting put back to the level above), so two people saving different settings at the same time keep both changes.
  When fresh settings arrive while the form is open, settings the person has not touched take the saved state and edits in progress are kept; a setting someone else saved while it was being edited keeps the edit and shows a note with "Use the saved value".
  Two people changing the same setting still end with the last one saved; a list setting (variance reasons, calendars) is one setting.
  Admins change tenant settings, project managers change project settings, and every change is audited with the overrides before and after.
- Variance reasons have a fixed key stored on reviews and an editable label.
  New reasons get a key from their label on the server.
  A reason recorded on any review cannot leave the effective list of that review's project, only be retired, so past reviews keep their label.
  This holds for project lists, tenant lists and resets to the level above; unused reasons can be removed.
- Settings that describe history are frozen where history is stored:
  a period keeps the dates it opened with, so a new period rule applies from the next period;
  a closed period keeps the behind-target threshold it closed with (`periods.behind_threshold_pct`).

## Consequences

- Changing a built-in default reaches every tenant that has not overridden it.
- Adding a setting is a schema change in one file plus its default; no migration unless existing columns move.
- `GET /api/v1/projects/:id` returns the effective `settings` instead of the former `periodKind` and `aiConfidenceThreshold` fields.
- Changing the period rule can make the next period short (a week ending on the 24th, then monthly closing on the 25th, gives a one-day period); the project settings screen shows the next period's dates.
- The reported vs AI flag is one rule for the API and every screen: the difference reaches the threshold in either direction (`aiVarianceLevel`).
- The floor stack marks a level behind plan past the delayed threshold, the same one that sets project status, instead of a fixed 10 points.
- Settings are read per request from two small JSONB columns; no cache is needed at current scale.
