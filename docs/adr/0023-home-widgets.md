# ADR 0023 - Home screens from a widget catalogue and a company layout

Date: 2026-12-12. Status: accepted.

## Context

The home screens were hand-written pages: the portfolio for directors and the project overview for project managers (shortcut 29).
Domain model 19 asks for widgets defined as configuration, so a company can rearrange them and vertical packs can add their own, and for money widgets that follow the role's field visibility (ADR 0019).
Where the layout lives, how widgets are named and how a role's tags remove widgets are expensive to change once companies have saved layouts.

## Decision

- **Catalogue in shared code.** `WIDGETS` in `packages/shared/src/widgets.ts` lists the widgets of each home screen (`portfolio`, `project`) with a fixed key, a title and description for the layout screen (label placeholders, filled by `withLabels`), an area (`full`, `main`, `side` on the portfolio; `full`, `half` on the project overview) and, for money widgets, the sensitivity tag a role needs (`needs`).
  Widget keys are stored in layouts, so they never change; a widget is retired by leaving it out of the catalogue, which drops it from every layout.
- **Layout is a company setting.** `homeLayout` in the settings model (ADR 0010) holds, per screen, an `order` and a `hidden` list of widget keys, validated against the catalogue.
  It is set at company level only; a project override is refused, as for calendars.
  Widgets the order does not name follow in catalogue order, so a widget added to the catalogue appears for every company without a layout change.
- **The API decides what a caller gets.** `homeWidgets(layout, screen, tags)` gives the widgets in order, without hidden ones and without those whose tag the role lacks.
  `GET /portfolio` and `GET /projects/:projectId/home` return this list as `widgets`, and work out the figures of the optional widgets (approvals, cash flow, cost risk, target line, milestones, hindrances) only when they are in it and the role may view the records behind them (cash view for cash flow and cost risk); project status and the money position are always worked out, as needs attention and the summary use them.
  Money in every response is redacted by `@Redact` as everywhere else.
  The web renders the list in order and keeps no layout logic of its own beyond placing areas.
- **Figures come from the reports' records.** Each widget reads what its report reads: approvals waiting use the approval engine's `canDecide` rule (ADR 0011); cash flow vs budget adds up each project's cash flow report (ADR 0013, 0015); cost overrun uses the BOQ's budget and done quantities and the cash flow report's invoiced or paid outflow; the target line uses the period review's figures (ADR 0007); milestones use the schedule forecast (ADR 0014).
  API tests compare each figure with its report.
- **One layout per company.** No per-role or per-person layouts yet: the portfolio is every role's first screen and its widgets already follow the role's tags.
  Vertical packs adding widgets is a later step: a pack would contribute catalogue entries under its own key prefix.

## Consequences

- A company reorders or hides widgets on Company settings > Home screens; the change applies to every user at once.
- An optional widget hidden by the layout costs nothing on the server.
- Adding a widget means a catalogue entry, a branch in the endpoint that serves its figures, a component, and a report comparison test.
- Stored layouts naming a widget that later leaves the catalogue fail validation; removing a widget needs a settings migration that drops its key.
