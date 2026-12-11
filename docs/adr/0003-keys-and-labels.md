# ADR 0003 - Internal keys and display labels

Date: 2026-12-11. Status: accepted.

## Decision

- Every domain concept and node type has a fixed internal key used in code, database, API, events and audit.
- Display labels are key-value configuration resolved in this order: project override, tenant override, vertical pack, system default.
- Labels have singular, plural and optional short forms. Languages use the same mechanism.
- The web app renders every domain word through a label helper; Excel import accepts keys or labels as headers.

## Consequences

- Customers can rename concepts (for example "site" shown as "Package" on roads) with no code change and no data migration.
- UI code must never hardcode domain words; reviews check for this.
