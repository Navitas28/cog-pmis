# ADR 0036 - Viewing CAD drawings in the browser: DXF only, as an interim

Date: 2026-12-17, rewritten 2026-12-18.
Status: superseded by ADR 0037 (server-side conversion) and ADR 0038 (one drawing renderer), 2026-12-18; kept for the reasoning on GPL code in browsers.
See `docs/plans/unified-cad-viewer.md`.

## Context

Design files (ADR 0035) include CAD drawings, and people expect to look at one without installing a CAD app.
Browsers draw PDFs and photos themselves; a CAD file needs a viewer library.
The libraries that read DWG (the closed AutoCAD format) are built on libredwg, which is licensed GPL-3.0.
Shipping that to every user's browser is distribution under the GPL, so the product owner decided (2026-12-17) that no GPL code reaches a browser: DWG is converted on the server, by a separate program, in a later step.
The first version of this ADR included `@mlightcad/libredwg-web` (libredwg as WebAssembly) to convert DWG in the browser.
That is removed.

## Decision

- **DXF is drawn in the browser** with `dxf-viewer` (MPL-2.0: changes to the library's own files must be shared, our code is not affected).
  It draws lines, polylines, arcs, circles, hatches, dimensions and text, and offers pan, zoom, fit to view and layers that can be switched off.
- **It is loaded on demand** (its 3D library is large) and parses the drawing in a web worker, so a big file does not freeze the page.
  The file is fetched straight from storage through the same signed link as a download, so the bucket's CORS rules must allow GET from the web origin, as they already allow PUT for uploads.
- **Text uses Roboto** (Apache 2.0, already used by the PDF reports), served from `apps/web/public/fonts`.
  The drawing's own fonts and styles are ignored.
- **DWG only downloads** until the server converts it (shortcut 154).
  The page says so and offers the file.

## Consequences

- A DXF that uses features the library does not draw (some 3D solids, proxy entities, images) shows without them, with a notice where the library reports it.
- Drawings are drawn as flat 2D views; there is no measuring or markup, and no pins (shortcut 148).
- The library pulls its own copy of `three`, so the web bundle holds two versions of it; only the DXF viewer chunk loads the second (shortcut 153).
- The viewer needs WebGL; without it the page says the drawing cannot be shown, and the file stays downloadable.
