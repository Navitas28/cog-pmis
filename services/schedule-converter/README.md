# Schedule converter

A small stateless Java service that reads schedule files with [MPXJ](https://www.mpxj.org/) and returns them as `ScheduleDocument` JSON, the neutral schedule format of PMIS (ADR 0025, plan item A1).
It holds no business rules: no outline roles, locations or BoQ.
The contract is `packages/shared/src/schedule-document.ts`; read its header comment before changing the mapper.

Accepted formats (the allowlist): MS Project MPP, MPX, MS Project XML (MSPDI), Primavera P6 XER and P6 XML (PMXML).
Everything else is refused before any MPXJ reader runs.

## Licence

MPXJ is licensed under the GNU Lesser General Public License, version 2.1 (LGPL-2.1).
We use it unmodified, as a separate jar (`/app/lib/mpxj-<version>.jar` in the image), which the LGPL allows in closed-source software.
If we ever change MPXJ itself, the changed MPXJ source must be published under the LGPL.
The pinned version is in `pom.xml` (`mpxj.version`, 16.12.0); upgrade deliberately, with every test green.

The two files under `src/test/resources/mpxj/` are copied from MPXJ's own test data and are also LGPL-2.1:

- `percent-complete-8.4.xer` from https://github.com/joniles/mpxj/blob/fd502e510b725c1be41ee03e25602147fa7b874c/junit/data/generated/task-percentcomplete/percent-complete-8.4.xer
- `percent-complete-8.4.pmxml` from https://github.com/joniles/mpxj/blob/fd502e510b725c1be41ee03e25602147fa7b874c/junit/data/generated/task-percentcomplete/percent-complete-8.4.pmxml

They are real P6 8.4 exports, but they have no activity codes, UDFs or lags, and MPXJ's `junit/data` has no public P6 file that does.
So `src/test/resources/p6/p6-sample.xer` and `p6-sample.pmxml` are our own: built in `P6Samples.sample()` (Activity IDs, activity codes "Tower" and "Floor", UDFs, SS and FF lags, a six-day calendar with a holiday) and written with MPXJ's P6 writers.
Regenerate them from this folder (the output is the same every time, so a diff shows a real change):

```sh
./mvnw -q test-compile
java -cp "target/test-classes:target/classes:$(./mvnw -q dependency:build-classpath -Dmdep.includeScope=test -Dmdep.outputFile=/dev/stdout)" com.cognecto.pmis.converter.P6Samples
```

## HTTP contract

| Request | Response |
|---|---|
| `GET /health` | `200 {"status":"ok"}` |
| `POST /convert` with the raw file as the body (`Content-Type: application/octet-stream`) | `200 application/json; charset=utf-8`, a `ScheduleDocument` |
| `POST /convert?format=mspdi` | `200 application/xml; charset=utf-8`, MS Project XML of the first project (debugging only) |

The file name for `source.fileName` comes from the `fileName` query parameter, else the `X-File-Name` header, else "schedule".

Errors are JSON, `{"error": "<code>", "message": "<sentence for people>"}`; the API may show the message as it is.

| Status | `error` | When |
|---|---|---|
| 400 | `empty_file`, `bad_request` | No body, or an unknown `format` |
| 404, 405 | `not_found`, `method_not_allowed` | Other paths or methods |
| 413 | `too_large` | Upload over `MAX_UPLOAD_MB`, or a document over `MAX_OUTPUT_MB` |
| 415 | `unsupported_format` | Not one of the allowlisted formats |
| 422 | `unreadable_file` | An allowlisted format that MPXJ cannot read (damaged, truncated) |
| 422 | `timed_out` | The conversion took longer than `TIMEOUT_SECONDS` |
| 503 | `busy` | Every conversion slot stayed taken for `QUEUE_WAIT_SECONDS`; has `Retry-After` |
| 500 | `internal_error` | A bug; details only in the converter's log |

## Security controls

- Format allowlist in two gates: the opening bytes must be an OLE document, an XER or MPX header, or XML (MPXJ's own detection would otherwise unpack zip files and open SQLite and Access databases), then the reader MPXJ picks must be one of the five allowed.
  The SQLite, Access and Swing dependencies of MPXJ are excluded from the build.
- XML is read by MPXJ with DOCTYPE declarations disallowed (no external entities, no entity expansion).
- Upload cap (50 MB) checked from `Content-Length` and while reading; output cap (200 MB).
- At most `MAX_CONCURRENT` (2) conversions at a time; a wall-clock timeout per conversion.
  A conversion still running `GRACE_SECONDS` after its timeout halts the process (exit code 70), so the restart policy brings back a clean one.
- In the container: `-Xmx512m -XX:+ExitOnOutOfMemoryError`, `restart: unless-stopped`, memory and process limits, non-root user, read-only root filesystem, `/tmp` on tmpfs (MPXJ copies an MPP upload there while reading it; nothing else is written), no Linux capabilities, `no-new-privileges`.
- Outbound network: the port is bound to localhost, the container has no working DNS, and Java sockets go through a SOCKS proxy on a closed port, so URL connections fail.
  This is defence in depth, not isolation: a hosted deployment should also deny egress with a network policy.
- Fuzz tests feed truncated, corrupted and garbage files, disallowed formats and hostile XML (`FuzzTest`).

## Settings

Environment variables, with defaults: `PORT` 9095, `HOST` 0.0.0.0, `MAX_UPLOAD_MB` 50, `MAX_OUTPUT_MB` 200, `TIMEOUT_SECONDS` 60, `GRACE_SECONDS` 10, `MAX_CONCURRENT` 2, `QUEUE_WAIT_SECONDS` 30, `JAVA_OPTS` (image only).

## Build, run and test

Needs Java 21; the Maven wrapper downloads Maven itself.
The Java build is not part of `npm test` or `npm run check`; API tests use the committed JSON fixtures and need no Java.

```sh
cd services/schedule-converter
./mvnw test                      # all JUnit tests (about 15 s), run with -Xmx256m
./mvnw package -DskipTests       # target/schedule-converter.jar with its libraries in target/lib
java -jar target/schedule-converter.jar serve                         # HTTP on port 9095
java -jar target/schedule-converter.jar convert in.xer out.json       # one file; --format=mspdi for MS Project XML
```

CLI exit codes: 0 done, 64 usage, 65 unsupported format, 66 unreadable or timed out, 67 too large, 74 file error; the message for people goes to standard error.

With Docker, from the repository root:

```sh
docker compose up -d --build schedule-converter
curl --data-binary @docs/samples/project.mpp 'localhost:9095/convert?fileName=project.mpp'
```

Tests that use `docs/samples/project.mpp` (a customer file kept out of git) are skipped when it is absent; copy it into `docs/samples/` to run them, or point `-Dsample.mpp=<path>` at it.
Contract tests validate every document against `packages/shared/schedule-document.schema.json` with a JSON Schema validator and repeat the zod reference checks (`Contract.java`).

## API fixtures

`apps/api/test/fixtures/project-from-mpp.json` and `p6-sample.json` are output of this converter, validated by `apps/api/test/schedule-fixtures.test.ts` with the zod schema.
Regenerate them after a mapper or contract change:

```sh
docker compose up -d --build schedule-converter
curl -sf --data-binary @docs/samples/project.mpp 'localhost:9095/convert?fileName=project.mpp' | jq . > apps/api/test/fixtures/project-from-mpp.json
curl -sf --data-binary @services/schedule-converter/src/test/resources/p6/p6-sample.xer 'localhost:9095/convert?fileName=p6-sample.xer' | jq . > apps/api/test/fixtures/p6-sample.json
```

## Mapping notes

- MS Project: every task is an activity except the project summary task (UID 0, outline level 0), which is the project itself; so the sample's 167 MPXJ tasks give 166 activities.
  Custom fields go to `udfDefinitions` when the file uses or names them (by alias, else by field name such as "Text1"); MS Project's empty values (0, No) are left out.
- Primavera P6: WBS elements go to `wbs`, never to `activities`; the project node of an XER (the root WBS element coded with the project ID) is the project, so XER and PMXML give the same tree.
  `percentComplete` follows the activity's percent complete type; lags carry the project's lag calendar.
- Durations and lags are hours (elapsed units at 24 hours a day); MS Project percent lags are turned into hours of the predecessor's duration.
- Calendars carry their resolved working week and exceptions (their own, then their base calendar's on days not covered); MS Project work weeks other than the default week are not written yet.
- Reader warnings and links that leave the project go to `warnings`.
