# ADR 0030 - Hosting on Railway with two containers

Date: 2026-12-15. Status: accepted.

## Context

The product has run only on developer machines: `npm run dev` with the API on port 3101, Vite on port 5180, the schedule converter and the storage and mail servers in `docker-compose.yml`.
The first customer needs it on the internet, with the database (Supabase, ADR 0024), object storage (ADR 0008), email (ADR 0020) and the schedule converter (ADR 0025) all reachable from it.
Some choices are expensive to change once customers use the product: whether web and API share an origin (the session cookie depends on it), how the code is packaged, where migrations run, and which platform holds the configuration.
The full design, with the checks made against the code and the platform documentation, is `docs/plans/docker-deployment.md`.

## Decision

- **Two containers.**
  `app` is built from the `Dockerfile` at the repo root and runs the NestJS API, the built web app and the pg-boss workers (ADR 0020) in one Node process.
  `schedule-converter` is built from `services/schedule-converter/Dockerfile` and stays a separate, stateless Java service (ADR 0025).
- **One origin for web and API.**
  The API serves the built web app when `WEB_DIST_DIR` is set (the image sets it), with long-lived caching for hashed assets, `no-cache` for `index.html`, and a fallback to `index.html` for deep links that never touches `/api`.
  The session cookie stays `sameSite=lax` and first-party, the web keeps calling the relative path `/api/v1`, and there is no CORS between web and API.
  Development is unchanged: `WEB_DIST_DIR` is unset and Vite serves the web.
- **Converter on the private network only.**
  It has no public domain; `app` calls it at `http://schedule-converter.railway.internal:9095` (`SCHEDULE_CONVERTER_URL`, written as a reference to the converter's private domain and port).
- **State lives outside the containers.**
  PostgreSQL is Supabase: `DATABASE_URL` is the transaction pooler (port 6543) and `DIRECT_DATABASE_URL` the session pooler (port 5432), because the direct host is IPv6-only and Railway's outbound IPv6 is off by default (ADR 0024).
  Files go to an S3-compatible bucket and email to an SMTP provider once there is an account; until then `EMAIL_PROVIDER=none`, so every email job fails visibly.
  Neither container writes anything it must keep, so any container can be replaced at any time.
- **Migrations as a release step.**
  `node apps/api/dist/src/db/migrate.js` runs from the new image before the new code takes traffic: Railway's pre-deploy command, a release job elsewhere.
  It applies the Drizzle migrations and installs or upgrades the pg-boss schema; a failure stops the deploy and the old deployment keeps serving.
  Never at container start, so restarts and extra replicas never migrate.
  Every migration stays backward compatible with the previous release, because the two run side by side for a moment.
- **Images that run anywhere.**
  - Debian slim (`node:22.x-trixie-slim`), pinned by tag and digest, for every Node stage.
  - Multi-stage builds: the runtime holds the built outputs, the API's production dependencies, the database certificate and the tester guides with their sample files (ADR 0029), and no source, tests, npm or corepack.
  - `tini` is PID 1 and starts `node` directly, so SIGTERM reaches Nest's shutdown hooks and pg-boss gets its 10 second graceful stop; Railway's draining time is set to 20 seconds for it (`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`).
  - The processes run as non-root users (`node` in `app`, user 10001 in the converter), and the code is owned by root, so the process cannot change it.
  - No BuildKit cache mounts: Railway requires a cache id tied to one Railway service, which would bind the Dockerfiles to one Railway project; ordinary layer caching on the manifests gives most of the gain on every builder.
  - The only build argument is `VITE_MAPTILER_KEY`, which is public by nature; secrets are runtime variables only.
- **Railway first, configured as code.**
  Both services are declared in `.railway/railway.ts` (Railway Infrastructure as Code), previewed with `railway config plan` and applied with `railway config apply`.
  Railway's older config as code (`railway.json`, `railway.toml`) is deprecated: new services cannot opt in, and the files stop being read on 2027-01-01.
  Secret values never enter the file: they are set in the dashboard as sealed variables and declared in the file as `preserve()`.
  Memory limits, the pre-deploy timeout and the generated domain are dashboard settings, listed in the deploy runbook.
  Watch patterns keep the two services apart, so a converter change does not rebuild `app` and an app change does not rebuild the converter.
  Both services run in Railway's Singapore region, its only Asia-Pacific region.
  The first Railway deployment is a hosted development environment, not production: it shares the existing Supabase project (Seoul) and bucket (Mumbai) with local development, with the cross-region latency accepted (shortcut 121).
  The images and the configuration are production-grade; a real production environment later gets its own Supabase project and bucket in Singapore.

## Alternatives rejected

- **Web on a static host or CDN, API elsewhere.**
  The session cookie would become cross-site: `sameSite=none`, CORS with credentials, a CSRF defence of its own, and browsers that block third-party cookies would break sign-in.
  A shared parent domain would avoid most of that, but ties every deployment to a DNS setup.
  One origin keeps the security model of development; a CDN can still sit in front of the one origin later.
- **A separate web server container (nginx or Caddy) in front of the API.**
  One more image, configuration and hop for serving a folder of files, which the API does in about 25 lines with tests.
- **Alpine for the app image.**
  Node's musl builds are an experimental platform, sharp's glibc build is its main one, and the size saving is small once `node_modules` is about 230 MB.
  The converter keeps Alpine: its jlink runtime is self-contained and needs only busybox for the healthcheck.
- **Distroless.**
  No shell, so `railway ssh` cannot run `create-tenant` or other operations scripts, and every platform command would need the full `node` path.
  Reconsider when operations no longer need a shell in the container.
- **Migrations at container start.**
  Every replica and restart would migrate, a crash loop would retry a broken migration forever, and the healthcheck window would include migration time.
- **Render, Fly.io, Google Cloud Run.**
  All can run these images unchanged, which is the point of the image design.
  Railway first because it builds both services from one GitHub repository with per-service watch patterns, runs the pre-deploy migration step natively, has a private network between services by name, keeps the whole project in one reviewed file, and needs no infrastructure account to manage.
  Render has private services and pre-deploy commands too and is the closest second choice.
  Fly.io gives the most low-level control (release commands, machine limits, more regions), with more operational surface: machines and their placement are ours to manage.
  Cloud Run scales to zero, which does not suit pg-boss workers that poll the database, and it needs a Google Cloud project, IAM and a registry before the first deploy.
  None of these is ruled out for good: section 7.3 of `docs/plans/docker-deployment.md` lists what any platform must provide.
- **Railway's own Postgres or buckets.**
  The data stays where it is (Supabase, ADR 0024; the S3 bucket, ADR 0008), so changing host later moves only containers.

## What Railway cannot do for the converter

The converter parses hostile files (ADR 0025).
`docker-compose.yml` hardens its container in ways Railway does not offer:

| Compose setting | On Railway | What still protects it |
|---|---|---|
| `read_only: true` | Not available: the root filesystem is writable. | User 10001 owns nothing outside `/tmp`; the code and runtime are owned by root. |
| `tmpfs /tmp` with a size cap | Not available: `/tmp` is the container's writable layer, bounded only by the platform's disk. | The upload cap (50 MB), the output cap, one temporary file per conversion and at most 2 conversions at a time. |
| `cap_drop: ALL`, `no-new-privileges` | Not configurable. | A non-root user, and no setuid binaries in the image. |
| `pids_limit: 128` | Not available. | The JVM's fixed thread use and the concurrency limit; the converter starts no processes. |
| `dns: 127.0.0.1` (no name lookups) | Not available: the container has outbound network. | `-DsocksProxyHost=127.0.0.1` in `JAVA_OPTS` makes Java's sockets fail; MPXJ fetches nothing. |
| `mem_limit: 768m` | A memory limit in the service settings, not in the file. | The fixed heap `-Xmx512m` with `ExitOnOutOfMemoryError` and the `ON_FAILURE` restart policy. |
| Port bound to `127.0.0.1` | No public domain on the service. | Only the private network reaches it, and only `app` calls it. |

The API also validates every converter response against the schedule document schema, and the converter holds no data or credentials, so a compromised converter can return a wrong schedule for one import and nothing more.
Platforms that support it (Docker, Kubernetes, ECS, Cloud Run) should run it with `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 768m`.
This gap is shortcut 113, accepted for now by the product owner (2026-12-15).
Revisit before onboarding customers who are not fully trusted, or when a security review asks.
The path then is to run the converter on Fly.io machines or Cloud Run with a read-only root filesystem and network locks, called over HTTPS with a shared key.

## Consequences

- One image to build, scan and roll back for the whole product; web and API versions can never mismatch.
- The images carry nothing Railway-specific, so moving to another platform means new platform settings and the same images.
- Schema changes reach production only through the pre-deploy step of a deploy.
- Operations scripts run as compiled JavaScript in the running image, through `railway ssh` or a one-off container (`node apps/api/dist/src/db/create-tenant.js ...`); `tsx` is not in the image.
- One `app` replica for now: a deploy waits for the healthcheck before switching traffic, but a crash restarts the only instance.
  pg-boss already allows more replicas; `JOBS_WORKERS=false` turns workers off on web-only ones.
- The variables in `.railway/railway.ts` are owned by the file: a variable added only in the dashboard is removed by the next apply unless the file declares it.
- Accepted for now, recorded as shortcuts 113 to 121: the converter hardening gap above, no lock around migrations, no compression or security headers on the served web app, Node 22 leaving long-term support, sharp extras in the image, no start-up refusal of development fallbacks in production, Node's default keep-alive behind Railway's proxy, no automated base image updates or image scanning, and the database and bucket outside Railway's region.
  Backlog items A6 (before the first customer) and A7 pay them back.
