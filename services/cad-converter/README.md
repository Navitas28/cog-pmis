# CAD converter

A small stateless Node service that turns DWG and DXF drawings into the `CadDrawing` document of PMIS (ADR 0037, `packages/shared/src/cad-drawing.ts`), with a thumbnail and, for DWG, the converted DXF.

- `POST /derive?fileName=<name>` with the raw file: 200 a zip (`drawing.v1.json`, `thumbnail.png`, `converted.dxf` for DWG); 413 too large, 415 not a drawing, 422 unreadable, each as `{ error, message }`.
- `GET /health`.
- Each derivation runs in a worker thread with a time cap (`TIMEOUT_SECONDS`, 120) and a heap cap (`MAX_HEAP_MB`, 1536); `MAX_CONCURRENT` (2) run at once.

Run: `docker compose up -d cad-converter` (port 9096), or `npm run dev -w @pmis/cad-converter`. Tests: `npm test -w @pmis/cad-converter` (builds first). `UPDATE_GOLDEN=1` rewrites `test/fixtures/plan.golden.json` after a deliberate change to the document.
The real DWG test reads a client sample from `docs/samples/cad` (ignored by git) and skips when it is not there.

## Licence

DWG is read by `@mlightcad/libredwg-web`, LibreDWG compiled to WebAssembly, which is licensed GPL-3.0. It runs only inside this service on our servers and is never sent to a browser or distributed. If the product ever ships on-premises, this service ships with LibreDWG's licence and a source offer.
