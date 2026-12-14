# ADR 0025 - Schedule converter

Date: 2026-12-13. Status: accepted.

## Context

Customers already plan in MS Project and Primavera P6, and send us their files as they are.
The schedule import reads only MS Project XML (MSPDI, `apps/api/src/imports/readers/msproject.reader.ts`); most people never save that format, so they must export it first.
The files we actually get are MS Project binary (`.mpp`), P6 XER, P6 XML (PMXML) and now and then MPX.
`.mpp` is an undocumented OLE compound format whose layout changes between MS Project versions.
XER and PMXML carry P6 semantics that a plain reader gets wrong: calendars, durations in hours, Activity IDs separate from the WBS, activity codes, user-defined fields (UDFs), several projects in one file, and text encodings.

MPXJ (Java, LGPL, about 20 years old) reads all of these into one model (`ProjectFile`) and is what most schedule tools use for it.
The npm options for XER and PMXML are small and immature, and none reads `.mpp`.
MPXJ has one main maintainer.

How we read these files, where the Java runs and what format comes back are expensive to change once the project import (ADR 0026) and the schedule import are built on them.

## Decision

- **MPXJ in a small Java service.** `services/schedule-converter/` is a stateless HTTP service on Java 21 with MPXJ pinned to one version (16.12.x) and the JDK `HttpServer`, no framework.
  It maps MPXJ's `ProjectFile` into our own JSON and holds no business rules: it does not classify, validate against a project or decide what to create.
  MPXJ's own Ruby gem uses the same pattern (Java writes JSON, the host language reads it).
- **Endpoints.**
  - `POST /convert` takes the raw file as the request body and returns a schedule document as JSON.
  - `POST /convert?format=mspdi` returns MSPDI XML, for debugging only; nothing in the API reads it.
  - `GET /health` for the container healthcheck.
  - A format outside the allowlist answers 415 and an unreadable file 422, both with a message written for people.
- **Every project in the file.** The converter reads with `readAll`, so every project in an XER or PMXML comes through; the user picks one in the API (ADR 0026).
  Reader warnings (`getIgnoredErrors()`) go into the document, so the import can show them.
- **Schedule document as the intermediate format.**
  The converter returns our own versioned `ScheduleDocument` JSON (`version: 1`), defined once as types and a zod schema in `packages/shared/src/schedule-document.ts` and exported as JSON Schema for the Java contract tests.
  It holds the source format and file name, every project, WBS nodes, activities (UID, GUID, Activity ID, WBS node, outline number and level, summary flag, type, dates, durations in hours, calendar, primary and secondary constraints, percent complete and its type, actual dates), activity codes with their values and assignments, UDF definitions and values, relationships (type, lag in hours, lag calendar), calendars (working week, hours per day, exceptions), resources and assignments, baselines and reader warnings.
  Durations and lags stay in hours next to each calendar's hours per day, so the API converts them to working days in one place (this pays back part of shortcut 86).
  - Not MSPDI XML: MSPDI is MS Project's own model, and converting P6 into it loses Activity IDs, activity codes, secondary constraints and every project but one, and gives each P6 activity the WBS code of its parent node, so codes are no longer unique.
  - Not MPXJ's built-in JSON writer: it mirrors MPXJ's internal model, changes with MPXJ versions and is not a contract we control.
    Our own format is the seam: MPXJ can be upgraded or replaced behind it without the API noticing.
- **One schedule format inside the API.** Plain MSPDI `.xml` uploads are still parsed in TypeScript, with no Java, but into the same `ScheduleDocument`.
  One builder turns a schedule document into activity rows, so every format shares one path into the import engine.
- **Format allowlist.** MPP, MPX, MSPDI, XER and PMXML.
  The service checks the format with `getProjectReaderProxy()` before reading, so MPXJ's other readers (SQLite, MDB, zip-based formats) never see an upload.
  Asta Powerproject and Phoenix are added only when a customer asks.
- **Hosting.** The service runs as `schedule-converter` in `docker-compose.yml` on port 9095 with a healthcheck, built by a multi-stage Dockerfile with a jlink runtime.
  The API calls it from the import job, never from the request (ADR 0020), at `SCHEDULE_CONVERTER_URL`.
  An upload of a converted format is stored and answered at once with the batch "uploaded" and `reading` (no sheet yet); a background job converts it once, keeps the schedule document beside the file (`read.json`) and finds the sheet, and every later step reads that document.
  The import screen follows the batch until it is read, then asks for the mapping step.
  The same jar has a CLI entry point (`convert <in> <out>`), so it can later run as a child process, on a function platform or on a container platform without new code.
- **Security controls.** Uploads are hostile until proven otherwise, and a parser of a binary format is the first thing to break.
  - Format allowlist checked before reading (above).
  - Upload size cap of 50 MB and a cap on the output size.
  - A fixed heap (`-Xmx`) with `-XX:+ExitOnOutOfMemoryError` and a restart policy, so a hostile file kills the converter, not the API.
  - A wall-clock timeout per request, and at most 2 conversions at a time per instance.
  - Non-root user, read-only filesystem, no outbound network; files are kept in memory or on tmpfs and never stored.
  - Fuzz tests with truncated and garbage files.
- **Java is optional at runtime.** When the converter is down or not configured, `.xml` uploads still work, and other formats fail with "Schedule conversion is unavailable; upload MS Project XML"; the job retries on the normal policy (ADR 0020).
  `npm test` uses committed schedule document fixtures (`apps/api/test/fixtures/*.json`), so it needs no Java; one integration test runs against the real service when it is available.
- **No native TypeScript readers for P6.** Writing XER and PMXML readers in TypeScript would mean solving again what MPXJ already solves (calendars, hour-based durations, activity codes, UDFs, several projects per file, encodings), and `.mpp` would still need MPXJ.
  We keep the MSPDI reader in TypeScript only because it already exists and needs no Java.
- **Licence.** MPXJ is LGPL.
  We use it unmodified as a library inside a separate service and do not distribute that service to customers, so the LGPL puts no obligation on the rest of the code.
  If we ever ship the converter to customers (on-premises), we ship it with MPXJ's licence and source offer, and keep MPXJ replaceable as a separate jar.
- **Bus-factor risk.** MPXJ has one main maintainer.
  Mitigation: the version is pinned and upgraded on purpose, never by range; golden-file tests (the sample `.mpp`, MPXJ's public XER and PMXML test files, a synthetic 20,000-activity XER) catch any change in output on upgrade; and the LGPL allows us to fork and maintain it if the project stops.
  Our own schedule document keeps the cost of a replacement inside the converter.
- **GraalVM native image later.** A native image would start in milliseconds and use less memory, which matters on function platforms.
  It works in principle, but MPXJ uses reflection, and the reflection configuration must be regenerated and tested on every MPXJ upgrade.
  Not now (shortcut 96); the JVM service is good enough for a job that runs a few times a day per customer.

## Failure modes

| Failure | What people see | What happens |
|---|---|---|
| Converter not configured or down | `.xml` imports as before; other formats: "Schedule conversion is unavailable; upload MS Project XML". | The import job fails the attempt and retries on the queue's policy; after the last retry the batch shows as failed with that message. |
| Format outside the allowlist | "This file type is not supported", with the supported list. | 415, no retry. |
| Unreadable or corrupt file | "The file could not be read", with MPXJ's reason when it has one. | 422, no retry. |
| File too large | The size limit and the file's size. | Refused before reading, no retry. |
| Hostile file exhausts memory | The same as a converter that is down, for that attempt. | The JVM exits, the container restarts; the attempt fails and retries; repeated failures leave the batch failed. |
| Conversion too slow | "The file took too long to convert". | The request times out; the job retries; the converter abandons the work. |
| Response does not match the schema | "Schedule conversion returned an unexpected result". | The API validates every response with the zod schema and refuses it; logged for us, no partial import. |
| File has reader warnings | The warnings in the import preview. | The import continues; warnings are kept with the batch. |

## Consequences

- MPP, MPX, XER and PMXML import with the same mapping, preview, dry run, import log and revert as Excel and MSPDI (ADR 0021).
- P6 Activity IDs, activity codes, UDFs, secondary constraints and every project in a file reach the API intact.
- A Java service joins the stack: one more container to build, run and patch, and Java in CI for the converter's own tests (not for `npm test`).
- A change to `ScheduleDocument` needs a new version number and matching changes on both sides; the contract tests fail until they agree.
- Two-way sync is not part of this decision.
  MPXJ writes MSPDI, XER and PMXML but never `.mpp`; a later `POST /export` on the same service fits (shortcut 94).
- Not done yet: P6 user baselines BL1 to BL3, activity steps, expenses, resource rates and cross-project links (shortcut 95).
