# ADR 0042 - Building the 3D model from a drawing

Date: 2026-12-22.
Status: accepted.
Builds on ADR 0039.
Plan: `docs/plans/drawing-driven-3d.md`.

## Context

Answering the shape questions building by building and placing each plan by hand is slow when one site sheet already shows every building.

## Decision

- The person boxes each building on one sheet; the outline is traced from the wall and column lines inside the box.
- The server writes, in one transaction, the outlines, the stacked levels and a placement of the sheet on each building, with its two bottom corners as reference points.
- Other sheets of the set are placed by their shift from the first one.
- The traced outline is stored as `generated`, not `dxf`: it can be adjusted by hand and stays when the plan is taken off.
- Where the sheet was already placed on a building, everything else placed there moves with it; otherwise the old placements of that building are removed and named in the answer.

## Consequences

- A drawing that does not show a building as its own outline needs that outline flattened to a rectangle or drawn on the map.
- Rooms mapped on a rebuilt building lose their shapes and are mapped again; the answer says where.
