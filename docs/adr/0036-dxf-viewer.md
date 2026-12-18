# ADR 0036 - Viewing CAD drawings in the browser: DXF and DWG

Date: 2026-12-17. Status: accepted.

## Context

Design files (ADR 0035) include CAD drawings, and people expect to look at one without installing a CAD app.
Browsers draw PDFs and photos themselves; a CAD file needs a viewer library.
The libraries that read DWG (the closed AutoCAD format) are built on libredwg, which is licensed GPL-3.0. Shipping that to every user's browser is distribution under the GPL, so it is a licensing decision for the owner, not an engineering one.

## Decision

- **DXF is drawn in the browser** with `dxf-viewer` (MPL-2.0: changes to the library's own files must be shared, our code is not affected). It draws lines, polylines, arcs, circles, hatches, dimensions and text, and offers pan, zoom, fit to view and layers that can be switched off.
- **It is loaded on demand** (its 3D library is large) and parses the drawing in a web worker, so a big file does not freeze the page. The file is fetched straight from storage through the same signed link as a download, so the bucket's CORS rules must allow GET from the web origin, as they already allow PUT for uploads.
- **Text uses Roboto** (Apache 2.0, already used by the PDF reports), served from `apps/web/public/fonts`. The drawing's own fonts and styles are ignored.
- **DWG is turned into DXF in the browser** with `@mlightcad/libredwg-web` (libredwg compiled to WebAssembly, about 8 MB) and then drawn by the same viewer. Nothing is converted or stored on the server. The WebAssembly is served by the web app at `/libredwg/libredwg-web.wasm` (a plugin in `vite.config.ts` copies it into the build) and fetched only when someone opens a DWG.
- **Licence: libredwg is GPL-3.0.** The product owner chose to include it (2026-12-17). Before the first customer release, have the licence reviewed: serving it to browsers is distribution under the GPL. The fallbacks are a server-side conversion or removing `dwg-to-dxf.ts` and the plugin, which turns DWG back into a download.

## Consequences

- DWG support depends on the library reading the file version: very old or very new DWG versions, and 3D solids, may fail with "This DWG could not be read", and the file stays downloadable.
- A DXF that uses features the library does not draw (some 3D solids, proxy entities, images) shows without them, with a notice where the library reports it.
- Drawings are drawn as flat 2D views; there is no measuring or markup, and no pins (shortcut 148).
- The library pulls its own copy of `three`, so the web bundle holds two versions of it; only the DXF viewer chunk loads the second.
