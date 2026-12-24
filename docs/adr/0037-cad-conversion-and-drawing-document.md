# ADR 0037 - CAD conversion on the server and the drawing document

Date: 2026-12-18.
Status: accepted.
Supersedes the DWG half of ADR 0036.
Plan: `docs/plans/unified-cad-viewer.md`, slice 2.

## Context

Clients send DWG and DXF drawings.
Browsers cannot read them, and the libraries that read DWG are built on LibreDWG (GPL-3.0), which must not ship to browsers (product owner, 2026-12-17).
Every screen that shows a drawing (the design file page now, the 3D space and node links later) needs one stable thing to read, not a file format with many releases.

## Decision

- **The server makes a drawing document** (`CadDrawing` v1, `packages/shared/src/cad-drawing.ts`) from each DWG or DXF version.
  Every screen reads only that, never the original.
  It is flat: blocks expanded, curves cut into segments, colours resolved, coordinates relative to an `offset`, model space only.
  It also holds layers, texts, plan regions (closed outlines with the text inside as their label), `areas` (the groups of entities that lie together, so a sheet with several plans or a few stray entities still fits) and warnings.
- **The `cad-converter` service** (`services/cad-converter`, Node 22) does the work: `POST /derive` takes the raw file and answers a zip of `drawing.v1.json`, `thumbnail.png` and, for DWG, `converted.dxf`.
  It is stateless, has no database and calls nothing.
  A derivation runs in a worker thread with a time cap (120 s) and a heap cap (1.5 GB), so a hostile or huge file stops only that thread.
  One job runs at a time (`MAX_CONCURRENT`), and a watch on the memory of the whole process stops it, besides the heap cap.
  Limits: 100 MB in, 64 MB of drawing document out.
- **DWG is read by LibreDWG as WebAssembly** (`@mlightcad/libredwg-web`) inside that worker thread, then the same DXF reader handles it (shortcut 155).
  The plan named the `dwg2dxf` program under `prlimit`; the container is the isolation either way, and the module needs no C toolchain on developer machines.
  LibreDWG runs only on our servers and is never distributed, so the GPL does not reach our code; an on-premises product would ship the converter with LibreDWG's licence and source offer.
- **The API holds a port** (`CadConverter`, `apps/api/src/design/cad/`): the HTTP client in production (`CAD_CONVERTER_URL`), a fixture in tests.
  An ODA-based service would be a second adapter.
  Completing an upload of a DWG or DXF queues one `design.derive` job in the same transaction (pg-boss, ADR 0020).
  The job downloads the bytes, derives, checks the drawing against the shared zod schema, keeps the files under `{version prefix}/derived/`, and marks the derivation `ready`.
  At start, versions that have no derivation (uploaded before this, or seeded) are queued once.
- **Tables:** `design_derivations` (one per version: queued, running, ready, failed, unsupported; the message for people; a summary) and `design_artifacts` (kind, key, size, sha256), both removed with the version.
- **Serving:** `GET .../versions/:versionId/derived/:kind` (`drawing`, `thumbnail`, `converted_dxf`) redirects to a short signed link, like the content route.

## Failure modes

| What happens | Result |
|---|---|
| No `CAD_CONVERTER_URL` | Derivation `unsupported` with "not set up"; the file still downloads; "Try again" works once a converter exists. |
| Converter down, slow or 5xx | The job retries on the default policy (three retries); after the last one the derivation is `failed` with a message. |
| 413, 415, 422 (too big, not a drawing, unreadable) | Failed at once, no retry, the converter's message is shown. |
| Drawing outside the schema | Failed at once with "unexpected result"; nothing is kept. |
| Version deleted while the job runs | The job keeps nothing and removes the derived files. |
| Hostile file | The worker thread is stopped at the time or heap cap; the converter answers 422. |

## Consequences

- DWG opens again, through the same viewer as DXF (ADR 0038).
- A new converter release does not re-derive old versions by itself; "Try again" does one at a time (shortcut 159).
- The converter is a third service on Railway and in compose; on Railway it runs without compose's container hardening, as the schedule converter does (shortcut 113 names both).
- Splines, pattern hatches, linetypes, fonts, paper space and xrefs are reduced or reported, not drawn (shortcuts 156 and 157).
- ODA is the named fallback if client DWGs of newer releases fail in LibreDWG: the trigger is any real client file that LibreDWG cannot convert and the client cannot resave.
