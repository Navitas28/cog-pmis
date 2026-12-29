# Production containers: design

Status: accepted (ADR 0030); the code changes of section 4.4 are merged, the images and `.railway/railway.ts` are written, nothing is deployed yet.
Date: 2026-12-15.
Scope: the production images for the `app` service (API, web and job workers in one Node process) the `schedule-converter` service (Java), the `cad-converter` service (Node, ADR 0037) and the `pdf-converter` service (Python, ADR 0048), how they run on Railway, and how the same images run on any other container platform.
Local development and tests keep `docker-compose.yml` as it is; nothing here depends on it.
The images and the configuration are built to production standards, but the first Railway deployment is a hosted development environment, not production: it shares the Supabase database and the bucket with local development (decided 2026-12-15, section 13.9).
A real production environment later gets its own Supabase project and bucket, in Singapore (`ap-southeast-1`, shortcut 121).

## 1. Summary of decisions

| # | Decision | Reason |
|---|---|---|
| D1 | Two images: `app` from a `Dockerfile` at the repo root, `schedule-converter` from `services/schedule-converter/Dockerfile`. | One process serves API, web and jobs on one origin; the converter stays isolated (ADR 0025). |
| D2 | Base image `node:22.24.0-trixie-slim`, pinned by tag and digest, for every Node stage. | glibc, official, small, has a shell for operations; sharp ships prebuilt glibc binaries for it. |
| D3 | Four stages: `base` (manifests), `deps` (full install), `prod-deps` (API runtime install), `build` (copy source once, build), plus the `runtime` stage. | Dependency layers are cached on the lockfile alone; the source is copied exactly once; the runtime gets only outputs. |
| D4 | The four workspace manifests are copied by name in one stage, not with `COPY --parents` or an extraction stage. | Works on every builder; a missing manifest makes `npm ci` fail loudly instead of silently. |
| D5 | Production dependencies come from `npm ci --omit=dev --workspace=@pmis/api --ignore-scripts`; `@pmis/api` and `@pmis/web` declare `@pmis/shared` as a dependency (done, commit 7299456). | Without the declaration the API image has no `@pmis/shared` and no `libphonenumber-js` and crashes at start (verified, section 3). |
| D6 | The runtime keeps the repo layout under `/app` (root `package.json`, `apps/api`, `packages/shared`, `apps/web/dist`, `docs/guides`). | The workspace symlinks, the certificate lookup and the migrations lookup resolve without new configuration; the guides and their sample files are one folder (`GUIDES_DIR`, ADR 0029). |
| D7 | No `tsx` in production: migrations and operations scripts run as compiled JavaScript from `apps/api/dist`. | `nest build` already compiles every script; only the migrations folder path needs a fix (section 3). |
| D8 | Migrations run as a separate one-off command, `node apps/api/dist/src/db/migrate.js`: on Railway as the pre-deploy command, elsewhere as a release job. | Runs once per deploy, before new code takes traffic, and a failure stops the deploy; never at container start. |
| D9 | The API serves the built web app itself when `WEB_DIST_DIR` is set, with an SPA fallback that never touches `/api`. | Single origin for the `sameSite=lax` session cookie; explicit and testable; off in development. |
| D10 | `tini` is PID 1, `node` is started directly in exec form, as the `node` user, with `NODE_ENV=production`. | Correct signal forwarding for the graceful pg-boss stop, no npm wrapper, no root. |
| D11 | npm and corepack are removed from the runtime image. | Nothing needs them at run time, and they carry their own CVE surface. |
| D12 | No BuildKit cache mounts in either Dockerfile. | Railway requires a service-specific `id=s/<service-id>-...`, which ties the file to one Railway service; ordinary layer caching gives most of the gain everywhere. |
| D13 | Railway is configured with Infrastructure as Code (`.railway/railway.ts`, TypeScript, generally available), not `railway.json`; settings it cannot hold are a dashboard checklist (section 13). | Railway has deprecated config as code: new services cannot opt in, and existing files stop being read on 2027-01-01 (verified on 2026-12-15, section 7.1). |
| D14 | `VITE_MAPTILER_KEY` is a build argument of the web build step only; no secret is ever a build argument. | It is public by nature (it ships in the JavaScript); secrets stay runtime variables. |
| D15 | Healthcheck path `/api/v1/health` on Railway; a Dockerfile `HEALTHCHECK` that uses `node` for platforms that honour it. | The endpoint already exists and checks the database (ADR 0024). |
| D16 | Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=20` on `app`. | Railway's default gap between SIGTERM and SIGKILL is 0 seconds, which would cut pg-boss's 10 second graceful stop. |
| D17 | No lock around the migration for now (shortcut 114). | One `app` replica and one deploy at a time make a race unlikely; the payback is a `pg_advisory_lock` around `migrate.ts` (backlog A6). |
| D18 | Restart policy `ON_FAILURE` (10 retries) for all services; the converter has no public domain. | A hostile file exits the JVM with an error, which `ON_FAILURE` restarts; `ALWAYS` is not available on Railway's free and trial plans. |
| D19 | All services in Railway's Singapore region (`asia-southeast1-eqsg3a`). | Railway's only Asia-Pacific region. The database (Supabase Seoul) and the bucket (Mumbai) stay where they are for now, with the latency accepted (decided 2026-12-15, shortcut 121, section 13.9). |
| D20 | The Railway deployment is a hosted development environment that shares the existing Supabase project and bucket with local development; it is not production. | Decided 2026-12-15 by the product owner; sharing has its own risks (section 10, risk 12). |
| D21 | `EMAIL_PROVIDER=none` in `.railway/railway.ts`: no email is sent. `SMS_PROVIDER=msg91` since 2026-12-17: sign-in codes go by SMS. | No SMTP account yet (decided 2026-12-15); every email job fails visibly instead of being dropped (ADR 0020). The MSG91 sender id `COGNCT` and OTP template were approved on 2026-12-17; until then `SMS_PROVIDER` was `none` and only admins with a password could sign in. |
| D22 | The schedule converter runs on Railway without the compose hardening (shortcut 113). | Accepted for now (decided 2026-12-15); revisit before onboarding customers who are not fully trusted, or when a security review asks, by moving the converter to Fly.io machines or Cloud Run with a read-only root and network locks, called over HTTPS with a shared key. |

## 2. Sources

Primary sources used, cited again where they matter.

- Docker build best practices: https://docs.docker.com/build/building/best-practices/
- Dockerfile reference (`COPY --parents` needs Dockerfile syntax 1.20, `COPY --exclude` 1.19, `HEALTHCHECK`): https://docs.docker.com/reference/dockerfile/
- Build context and `.dockerignore`: https://docs.docker.com/build/concepts/context/
- Node.js Docker best practices: https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md
- npm ci: https://docs.npmjs.com/cli/v10/commands/npm-ci
- npm workspaces: https://docs.npmjs.com/cli/v10/using-npm/workspaces
- sharp installation (prebuilt binaries, cross-platform lockfiles, glibc allocator): https://sharp.pixelplumbing.com/install
- NestJS serve static recipe: https://docs.nestjs.com/recipes/serve-static
- Express static: https://expressjs.com/en/5x/api.html#express.static
- Vite environment variables: https://vite.dev/guide/env-and-mode
Railway pages checked again on 2026-12-15 (each page also has a Markdown version at the same URL with `.md` appended):

- Railway Dockerfiles (detection, custom path, build ARGs, cache mount ids): https://docs.railway.com/builds/dockerfiles
- Railway build configuration (root directory, watch paths from `/` even with a root directory): https://docs.railway.com/builds/build-configuration
- Railway config as code (deprecated) and its field names (`restartPolicyType`, `restartPolicyMaxRetries`, `drainingSeconds`): https://docs.railway.com/config-as-code/reference
- Railway Infrastructure as Code (status, deprecation of config as code, commands, migration): https://docs.railway.com/infrastructure-as-code
- Railway Infrastructure as Code reference (`service`, `github`, `build`, `preDeploy`, `healthcheck`, `replicas`, `env`, `preserve()`, generated secrets, variables policy): https://docs.railway.com/infrastructure-as-code/reference
- The TypeScript SDK the file imports: https://www.npmjs.com/package/railway (version 3.23.1, `railway/iac`)
- Railway monorepos: https://docs.railway.com/deployments/monorepo
- Railway healthchecks (2xx, default timeout 300 s, host `healthcheck.railway.app`, uses `PORT`): https://docs.railway.com/deployments/healthchecks
- Railway pre-deploy command (separate container, no retry, timeout 1 to 3600 s set in the dashboard): https://docs.railway.com/deployments/pre-deploy-command
- Railway restart policy (`ALWAYS` not on free and trial plans): https://docs.railway.com/deployments/restart-policy
- Railway deployment teardown (overlap and draining, `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`): https://docs.railway.com/deployments/deployment-teardown
- Railway regions: https://docs.railway.com/deployments/regions
- Railway variables (references, sealed variables): https://docs.railway.com/variables
- Railway SSH: https://docs.railway.com/cli/ssh
- Railway start command (overrides ENTRYPOINT and CMD, exec form): https://docs.railway.com/deployments/start-command
- Railway private networking (IPv4 and IPv6): https://docs.railway.com/networking/private-networking/how-it-works
- Railway outbound IPv6 (opt-in per service): https://docs.railway.com/networking/outbound-networking
- Supabase IPv4 and IPv6: https://supabase.com/docs/guides/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP
- Node.js release schedule: https://nodejs.org/en/about/previous-releases
- OCI image annotations: https://github.com/opencontainers/image-spec/blob/main/annotations.md
- Docker SBOM attestations: https://docs.docker.com/build/metadata/attestations/sbom/

## 3. What the repo does today (checked, with corrections)

Checked in the code and, where marked, by experiment in `node:22-bookworm-slim` with the real lockfile.

- npm workspaces `packages/*` and `apps/*`, lockfile version 3, local Node 22.23, npm 10.9.
- Build order: `@pmis/shared` (esbuild to `dist/index.cjs`), then `@pmis/api` (`nest build` with SWC, no type check, output `apps/api/dist/src/main.js`), then `@pmis/web` (`tsc --noEmit && vite build`).
- **Correction (fixed in commit 7299456): `@pmis/api` did not declare `@pmis/shared`.**
  It imports `@pmis/shared` (compiled to `require("@pmis/shared")`), but its `package.json` lists neither `@pmis/shared` nor `libphonenumber-js`.
  It works today only because a full workspace install links every workspace at the root.
  Experiment: `npm ci --omit=dev --workspace=@pmis/api` produced `node_modules/@pmis/api` but no `node_modules/@pmis/shared` and no `libphonenumber-js`, so the API would fail at its first `require`.
  With `"@pmis/shared": "*"` added to the API's dependencies (and the lockfile updated, one line), the same command links `@pmis/shared` and installs `zod` and `libphonenumber-js`, and installs no React, Vite, TypeScript, tsx or Nest CLI.
  The web app had the same undeclared dependency; it did no harm there because the web is bundled, and it is declared now too.
- **Correction (fixed in commit ec00c9a): the compiled migration could not find its migrations.**
  `migrate.ts` used `path.join(__dirname, "../../drizzle")`, which under `tsx` is `apps/api/drizzle` but compiled is `apps/api/dist/drizzle`, which does not exist.
  It now finds `apps/api/drizzle` by walking up from `__dirname` (`packagePath`), the way `client.ts` finds `certs/`, so the same code works from `src` and from `dist`.
  `nest build` compiles `migrate.ts` and every operations script (`create-tenant`, `create-user`, `delete-tenant`, `media/backfill`, `seed`) into `dist`, each with its own `main()`.
- **Addition: `nest build` also compiles the 50 `*.test.ts` files under `src` into `dist`.**
  They never load at run time, but they should not ship; the `.dockerignore` below keeps them out of the build context, which also keeps them out of `dist`.
- `apps/api/src/db/client.ts` finds `certs/supabase-root-2021.crt` by walking up from `__dirname`, so from `apps/api/dist/src/db` it finds `apps/api/certs`.
  The runtime image must contain `apps/api/certs/supabase-root-2021.crt`.
  Other hosts use `DATABASE_CA_CERT` or Node's bundled CA store, which needs no OS package.
- `apps/api/src/env.ts` loads `.env` only from the repo root, found as the first directory upwards whose `package.json` has `workspaces`.
  In the image that root is `/app`, and `/app/.env` never exists because `.dockerignore` excludes `.env*`.
  `PMIS_LOCAL_DEV` is never set in the image, so no development defaults apply.
- **Addition: the help module reads files at start.**
  `GUIDES_DIR` or `<repo root>/docs/guides` gives the tester guides (ADR 0029), and the help samples come from the `files/` folder inside it (`docs/guides/files`, commit 60e7d77), matched against the allow-list in `apps/api/src/help/samples.ts`.
  Without the folder the API starts and serves an empty help library.
  Test companies are a production feature (ADR 0028), so the image ships `docs/guides` (with its sample files) at `/app/docs/guides` and sets `GUIDES_DIR` to it.
  Nothing else from `docs/` and nothing from `e2e/` is needed in the image or the build context.
- **Addition: customer files sit in `docs/samples` locally.**
  They are gitignored, so Railway (which builds from git) never sees them, and `.dockerignore` keeps all of `docs/` except `docs/guides` out of a local build context.
- `main.ts`: `PORT` (default 3101), `TRUST_PROXY` hop count, `enableShutdownHooks()`; `app.listen(port)` with no host binds `::`, which accepts IPv4 and IPv6.
- `GET /api/v1/health` exists, is public, and answers 200 or 503 depending on `select 1`.
- The API writes nothing to its own disk at run time (multer keeps uploads in memory, files go to S3), so a read-only root filesystem works.
- No production dependency has an install script (only `esbuild`, `@swc/core`, `fsevents` and `fs.realpath`, all build-time), so the production install can use `--ignore-scripts`; sharp still loaded with it (experiment).
- sharp 0.35.6 uses prebuilt `@img/sharp-*` packages, and the lockfile made on macOS already records the Linux x64 and arm64 ones with integrity hashes, so `npm ci` on Linux installs the right binary (experiment: `require("sharp")` worked on Linux).
  npm also installs the musl and wasm32 variants (about 28 MB unused); `--libc=glibc` did not filter them with `npm ci`; accepted, see risks.
- `xlsx` comes from `https://cdn.sheetjs.com/...tgz` with an integrity hash in the lockfile, so the install needs that host but cannot be served altered content.
- The web reads only `VITE_MAPTILER_KEY` (`apps/web/src/components/map/basemaps.ts`) and `import.meta.env.DEV`; it calls the API at the relative path `/api/v1`.
  `vite.config.ts` sets `envDir: "../.."`; Vite also reads `VITE_*` from the process environment, which is how the build argument reaches it.
- The converter reads `HOST` (default `0.0.0.0`), `PORT` (default 9095), `MAX_UPLOAD_MB`, `MAX_OUTPUT_MB`, `TIMEOUT_SECONDS`, `GRACE_SECONDS`, `MAX_CONCURRENT`, `QUEUE_WAIT_SECONDS`, and `JAVA_OPTS` through its entrypoint.

## 4. The `app` image

### 4.1 Base image

Chosen: `node:22.24.0-trixie-slim@sha256:8aab0e10f343ab58893adc2250a47ec2bd1d3bf0d255e2d971a3045abbaea4e1` (Debian 13, glibc 2.41).

- `bookworm-slim` (Debian 12) is the older release; `node:22-slim` still points at it, so name the Debian release explicitly.
- Alpine: sharp has musl binaries, but Node's musl builds are an experimental platform, the glibc to musl difference adds a class of bugs, and there is no size gain worth it once `node_modules` is 230 MB.
- Distroless (`gcr.io/distroless/nodejs22-debian13`): no shell, so `railway ssh` cannot run `create-tenant`, and Railway's start and pre-deploy commands replace the entrypoint, so every command would need the full node path.
  Reconsider once operations scripts no longer need a shell in the container.
- Chainguard: the free tier publishes only `latest`, so pinning a version needs a paid plan.
- Pin the exact tag and the index digest (multi-arch, so the same line works on amd64 and arm64), and let Renovate or Dependabot raise pull requests to bump both.
  The digest makes builds reproducible; the tag keeps the line readable.
- Declare the image once as `ARG NODE_IMAGE=...` before the first `FROM`, so every stage uses the same one.

### 4.2 Stages

The `Dockerfile` at the repo root is the source of truth; the excerpts below show its shape and the reasons.

```dockerfile
# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:8aab0e10f343ab58893adc2250a47ec2bd1d3bf0d255e2d971a3045abbaea4e1

# 1. Manifests only. Cached until a package.json or the lockfile changes.
FROM ${NODE_IMAGE} AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# 2. Every dependency, for building.
FROM base AS deps
RUN npm ci --no-audit --no-fund

# 3. Only what the API needs at run time (runs in parallel with deps and build).
FROM base AS prod-deps
RUN npm ci --omit=dev --workspace=@pmis/api --ignore-scripts --no-audit --no-fund

# 4. The source, copied once, and the builds.
FROM deps AS build
COPY . .
RUN npm run build -w @pmis/shared && npm run build -w @pmis/api
ARG VITE_MAPTILER_KEY
RUN npm run build -w @pmis/web
```

- `base` copies the four manifests and the lockfile once; both installs start from it, so the manifest list exists in one place.
- Listing four manifests by name is deliberate (D4).
  `COPY --parents packages/*/package.json apps/*/package.json ./` is stable since Dockerfile syntax 1.20, but it depends on the builder honouring the `# syntax` line (Kaniko, Buildah and older engines do not), and Railway does not document its frontend version.
  A manifests-extraction stage (`COPY . .` then `find -name package.json`) copies the whole repo a second time, which the "copy once" rule forbids.
  The risk of the hand list is a new workspace being forgotten; `npm ci` then fails because the lockfile names a workspace with no manifest, so the mistake cannot reach production.
- `deps` keeps install scripts on, because esbuild and SWC validate their native binaries in them.
- `prod-deps` installs into the same layout as the build: root `node_modules` with the `@pmis/shared` and `@pmis/api` links, plus any nested `apps/api/node_modules` or `packages/shared/node_modules` npm creates for version conflicts (today they are empty folders).
  `npm prune --omit=dev` on the build stage is not used: it keeps the web app's runtime dependencies (React, three.js, MapLibre, ECharts), which the bundled web does not need.
- `build` copies the filtered context once.
  The copy overwrites the manifests with identical files and adds nothing to `node_modules`, because `.dockerignore` excludes every `node_modules`.
  `ARG VITE_MAPTILER_KEY` sits right before the web build, so a new key rebuilds only the web, and the shared and API builds stay cached.
  Railway passes a service variable to a build only when the Dockerfile declares it with `ARG` in that stage (https://docs.railway.com/guides/dockerfiles).

```dockerfile
# 5. The runtime image: outputs only.
FROM ${NODE_IMAGE} AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production \
    WEB_DIST_DIR=/app/apps/web/dist \
    GUIDES_DIR=/app/docs/guides
WORKDIR /app
# Manifests and production node_modules, workspace links included.
COPY --from=prod-deps /app ./
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/drizzle apps/api/drizzle
COPY --from=build /app/apps/api/certs/supabase-root-2021.crt apps/api/certs/
COPY --from=build /app/apps/web/dist apps/web/dist
# The tester guides and, in their files/ folder, the samples the help module serves (ADR 0029).
COPY --from=build /app/docs/guides docs/guides
USER node
EXPOSE 3101
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3101)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/api/dist/src/main.js"]
ARG RAILWAY_GIT_COMMIT_SHA
ARG GIT_SHA=${RAILWAY_GIT_COMMIT_SHA:-unknown}
LABEL org.opencontainers.image.title="cognecto-pmis-app" \
      org.opencontainers.image.source="https://github.com/Navitas28/cog-pmis" \
      org.opencontainers.image.revision="${GIT_SHA}"
```

- Files stay owned by root and readable by `node`, so the process cannot change its own code; nothing needs to be writable.
- `COPY --from=prod-deps /app ./` brings the root `package.json` too; it is what makes `/app` the repo root for `env.ts`, and it holds no secrets.
- `docs/guides` is the only documentation in the build context (section 4.3), and its `files/` folder holds exactly the sample files the help module serves.
- The `HEALTHCHECK` uses `node` because the slim image has no `curl` or `wget`; Docker, Compose and Swarm use it, and Railway, Kubernetes, Cloud Run and ECS use their own checks.
- `GIT_SHA` is the last instruction, so a new commit changes only metadata; it defaults to `RAILWAY_GIT_COMMIT_SHA`, which Railway passes to a build when the Dockerfile declares it (https://docs.railway.com/builds/dockerfiles).
- PID 1 (D10): Node does not reap zombies and keeps default signal handling off as PID 1 (https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md).
  `tini` forwards SIGTERM to Node, where Nest's shutdown hooks stop pg-boss with its 10 second grace (ADR 0020).
  `docker run --init` would do the same but is not available on Railway, Cloud Run or ECS, so `tini` lives in the image.
  A Railway start command or pre-deploy command replaces ENTRYPOINT and CMD (https://docs.railway.com/deployments/start-command), so the `app` service sets no start command and keeps the image's.
- `npm start` is never the command: npm would sit between the platform and Node and may not forward SIGTERM.
- Memory: Node 22 sizes its heap from the container's cgroup limit; set `NODE_OPTIONS=--max-old-space-size=<MB>` only if measurements show a need.

Measured size: about 675 MB on disk and about 140 MB compressed, sharp's unused musl and wasm32 builds included; the product owner decided on 2026-12-15 to leave the size as is.

### 4.3 `.dockerignore` (repo root)

The file at the repo root is the source of truth.
It is a deny list, so a new config file under `apps/web` or `apps/api` reaches the build without an edit:

- Out: every `node_modules`, `dist`, `dist-e2e`, `coverage` and build cache; local state (`storage/`, test reports); tooling and repository metadata (`.git`, `.github`, `.claude`, `.railway`, editor folders, compose files, the Dockerfile itself, `CLAUDE.md`); `services/` (the converter has its own context); every test (`e2e/`, `apps/api/test/`, `*.test.ts(x)`, `*.spec.ts(x)`, `playwright.config.ts`).
- Documentation: `docs/**` is out and `docs/guides/**` is re-included, which brings the guides and their `files/` folder (ADR 0029).
  Nothing from `docs/samples` (real customer files) or `e2e/fixtures` is needed any more.
- Last, so they win even inside re-included folders: `.env` files, keys and certificates (`*.pem`, `*.key`, `*.p12`, `*.pfx`), `.npmrc`, logs and OS litter.

Notes:

- The `vitest.config.*` files stay in the context, because `apps/web/tsconfig.json` lists `vitest.config.ts` in `include` and the web build type checks it.
- Re-including a path inside an excluded folder works in `.dockerignore` (unlike `.gitignore`), because Docker matches each path against the patterns in order and the last match wins (https://docs.docker.com/build/concepts/context/).
- The Supabase CA certificate is a `.crt`, so the key and certificate patterns do not exclude it.

### 4.4 Code changes the image needs

1. Done (commit 7299456): `apps/api/package.json` and `apps/web/package.json` declare `"@pmis/shared": "*"`, and the lockfile records it.
2. Done (commit ec00c9a): `migrate.ts` finds `apps/api/drizzle` by walking up from `__dirname` (`packagePath`), shared with the certificate lookup in `client.ts`, with a test from a `dist/src/db`-shaped path.
3. Deferred, shortcut 114 (backlog A6): a `pg_advisory_lock` on a fixed key, on the direct connection, for the whole migration run, so two runs (two overlapping deploys, a deploy and a manual run) wait for each other instead of racing.
   Drizzle's migrator records applied migrations but takes no lock of its own.
   The session pooler (port 5432) keeps one server session per client, so a session-level lock would hold there.
   Until then: one `app` replica, one deploy at a time, and no manual migration while a deploy runs.
4. Static serving of the web app (section 4.5), in `apps/api/src/web-app.ts`.
5. Deferred, shortcut 119 (backlog A6): `server.keepAliveTimeout` 65 seconds and `headersTimeout` 66 seconds after `listen`, so a proxy that reuses idle connections longer than Node's 5 second default never gets a closed socket (a known cause of sporadic 502s behind load balancers).
6. Deferred, shortcut 118 (backlog A6): refuse to start with `NODE_ENV=production` when `S3_BUCKET` or `DATABASE_URL` is unset, because the code then falls back to local development values (`localhost:9010` storage with development keys, `localhost:5440` database).

### 4.5 Static serving in the API

Chosen: a small Express middleware in `configureApp` (`apps/api/src/main.ts`), active only when `WEB_DIST_DIR` is set.

- `WEB_DIST_DIR` follows the `GUIDES_DIR` pattern: unset means the API serves no web (development, tests, an API-only deployment); set but without `index.html` stops the start with a clear message.
  The image sets it to `/app/apps/web/dist`.
- Hashed files under `/assets/` get `Cache-Control: public, max-age=31536000, immutable`.
- Other files from `public/` (`favicon.svg`, `geo/india-boundary.geojson`) get `Cache-Control: public, max-age=3600`.
- Any other `GET` or `HEAD` whose path does not start with `/api/` and whose `Accept` includes `text/html` gets `index.html` with `Cache-Control: no-cache`, so a new deploy is picked up at once and TanStack Router handles the path.
- Everything under `/api/` goes to Nest as today, so an unknown API path still gets Nest's JSON 404, never `index.html`.
- `express.static` with `index: false`, `fallthrough: true` and `setHeaders` covers the first two rules (https://expressjs.com/en/5x/api.html#express.static).
- `@nestjs/serve-static` (https://docs.nestjs.com/recipes/serve-static) can do the same with `exclude: ['/api/{*path}']`, but its fallback rules and path syntax changed with Express 5 and Nest 11, and it is one more dependency for about 25 lines of code we can test directly; not chosen.
- Tests: an API test with a temporary `WEB_DIST_DIR` checks the three cache headers, the SPA fallback for a deep link, a JSON 404 for `/api/v1/nope`, and that the health endpoint is unaffected.
- Not now, shortcut 115 (backlog A6): response compression and security headers (CSP) for the HTML.

## 5. The `schedule-converter` image

The existing `services/schedule-converter/Dockerfile` is sound: multi-stage, jlink runtime, non-root user 10001, exec form, fixed heap with `ExitOnOutOfMemoryError`, `.dockerignore` present.
Changes for portability:

1. Replace the cache mount with a dependency layer:

   ```dockerfile
   COPY pom.xml .
   RUN mvn -B -q dependency:go-offline
   COPY src/main src/main
   RUN mvn -B -q package -DskipTests
   ```

   The dependency layer is rebuilt only when `pom.xml` changes, on any builder.
   `go-offline` can miss a plugin dependency resolved late, so the `package` step stays online rather than using `-o`.
   A Railway-style cache mount (`id=s/<service-id>-/root/.m2`) would bind the file to one Railway service id and means nothing elsewhere.
2. Make the `HEALTHCHECK` follow `PORT`: `CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1` in shell form.
   Today it hard-codes 9095 and would fail on a platform that sets another `PORT`.
3. Keep `HOST` defaulting to `0.0.0.0` in the image, and set `HOST=::` as a variable on Railway.
   Railway environments created before 2025-10-16 resolve private names to IPv6 only (https://docs.railway.com/networking/private-networking/how-it-works).
   Binding `::` fails on hosts with IPv6 disabled in the kernel, so the image default stays IPv4.
4. Pin `eclipse-temurin:21-jdk-alpine` to a full version (for example `21.0.x_y-jdk-alpine`) and every base image by digest, and use the current supported Alpine minor in the last stage.
5. Add the same OCI labels as the app image.
6. Keep `ENTRYPOINT` with `exec java`, so the JVM is PID 1 and receives SIGTERM directly; it spawns no children, so it needs no `tini`.

Compose hardening Railway cannot reproduce, and what replaces it (ADR 0030, shortcut 113):

| Compose setting | On Railway |
|---|---|
| `mem_limit: 768m` | Set the service memory limit in Railway's service settings; the fixed `-Xmx512m` in `JAVA_OPTS` still bounds the heap. |
| `restart: unless-stopped` | Restart policy `ON_FAILURE` with 10 retries, in `.railway/railway.ts`: an out-of-memory exit from a hostile file is an error exit, so it restarts. `ALWAYS` is not offered on Railway's free and trial plans; on a paid plan it removes the retry limit. |
| `read_only: true`, `tmpfs /tmp` with a size cap | Not available; `/tmp` is the container's writable layer. The process still runs as a non-root user that owns nothing outside `/tmp`, and the upload cap, the output cap and the concurrency limit bound what it writes. |
| `cap_drop: ALL`, `no-new-privileges` | Not configurable; the non-root user and the absence of setuid binaries in the image are the mitigation. |
| `pids_limit: 128` | Not available. The converter starts no processes, and the concurrency limit bounds its threads. |
| `dns: 127.0.0.1` (no name lookups) | Not available. The `socksProxyHost=127.0.0.1` setting in `JAVA_OPTS` still makes Java's sockets fail, but the container itself has outbound network. |
| Port bound to `127.0.0.1` | No public domain on the service; only the private network reaches it. |

Generic platforms (ECS, Kubernetes, Cloud Run, plain `docker run`) can reproduce most of the first column (`--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 768m`), and should.

## 6. Migrations

Chosen: a one-off run of `node apps/api/dist/src/db/migrate.js` in the new image, before the new code takes traffic.

- Railway: the `app` service's pre-deploy command (`preDeploy` in `.railway/railway.ts`).
  It runs in a separate container from the new image, with the service's variables, on the private network; a non-zero exit stops the deploy and is not retried (https://docs.railway.com/deployments/pre-deploy-command).
  Set its timeout to 600 seconds in the service settings, because the default is no limit; the field appears only once the command is set, and the IaC reference has no option for it.
- Fly.io: `release_command`; Cloud Run: a Cloud Run job run before the service update; ECS: a `run-task` in the pipeline; plain Docker: `docker run --rm --env-file prod.env <image> node apps/api/dist/src/db/migrate.js`.
  Overriding only the command keeps `tini` as the entrypoint.
- It uses `DIRECT_DATABASE_URL` (ADR 0024), here the Supabase session pooler on port 5432, reachable over IPv4.
  The direct host `db.<ref>.supabase.co` is IPv6 unless the paid IPv4 add-on is bought, and Railway's outbound IPv6 is off until enabled per service (https://docs.railway.com/networking/outbound-networking).
- Why not at container start: every replica and every restart would migrate, a crash loop would retry a failing migration forever, and the healthcheck window would include migration time.
- No lock yet (D17, shortcut 114): two overlapping deploys, or a manual run during a deploy, would race.
  Railway does not document whether the pre-deploy command runs once per deploy or once per replica, which matters only with more than one replica.
  Until the lock lands: one replica, wait for a deploy to finish before the next, and never run the migration by hand while a deploy is in progress.
- The old deployment keeps serving while the pre-deploy runs, and both versions overlap briefly after it, so every migration must be backward compatible with the previous release (add first, remove in a later release).
- The same script installs or upgrades the pg-boss schema (ADR 0020), so a pg-boss upgrade also lands before the new code starts.
- Operations scripts run the same way, from a shell in a running container (`railway ssh`) or as a one-off container: `node apps/api/dist/src/db/create-tenant.js --code ... --name ...`, `create-user.js`, `delete-tenant.js` (needs a terminal, because it asks for confirmation), `../media/backfill.js`.
  The `npm run tenant:create` wrappers stay for development; a short section in `CLAUDE.md` lists the commands for the hosted environment.
  `db:seed` and `db:reset` are for development and demos only and will not be run against a real production database.

## 7. Railway configuration

### 7.1 Infrastructure as Code, verified

Checked against Railway's documentation on 2026-12-15:

- Config as code (`railway.json`, `railway.toml`) is deprecated; new services cannot opt in, and existing files stop being read on 2027-01-01 as a hard cutoff (https://docs.railway.com/infrastructure-as-code).
- Infrastructure as Code replaces it: one `.railway/railway.ts` per project, TypeScript generally available (Python and Go in beta), evaluated by the Railway CLI with `railway config plan` (read-only preview) and `railway config apply` (applies after confirmation).
- Railway does not read `.railway/` during deploys; only `plan` and `apply` do.
  A change to the file therefore takes effect when someone applies it, not when it is pushed.
- The file needs the `railway` npm package (`railway/iac`).
  It lives in `.railway/package.json` (pinned to 3.23.1, with its own lockfile), not in the root workspaces, so it is never in an image and never in the API's dependency tree; `npm install --prefix .railway` installs it.
  The SDK needs Railway CLI 5.42.1 or newer, because the IaC engine ships in the CLI.
- Railway's CLI is not installed on the development machine yet, so the file has been checked by evaluating it with the SDK, type checking it against the SDK's types and linting it, but not yet with `railway config plan` (section 13.4).

### 7.2 `.railway/railway.ts`

The file in the repo is the source of truth; each non-obvious setting has a comment there.
In short:

| Setting | `schedule-converter` | `app` |
|---|---|---|
| Source | `github("Navitas28/cog-pmis", { branch: "main", rootDirectory: "services/schedule-converter" })` | `github("Navitas28/cog-pmis", { branch: "main" })` |
| Build | `builder: "DOCKERFILE"`, `dockerfilePath: "Dockerfile"` (inside the root directory) | `builder: "DOCKERFILE"`, `dockerfilePath: "Dockerfile"` (repo root) |
| Watch patterns | `/services/schedule-converter/**` | `/apps/**`, `/packages/**`, `/package.json`, `/package-lock.json`, `/Dockerfile`, `/.dockerignore`, `/docs/guides/**` |
| Pre-deploy | none | `node apps/api/dist/src/db/migrate.js` |
| Healthcheck | `/health`, 60 s | `/api/v1/health`, 120 s |
| Replicas and region | 1 in `asia-southeast1-eqsg3a` | 1 in `asia-southeast1-eqsg3a` |
| Restart policy | `ON_FAILURE`, 10 retries | `ON_FAILURE`, 10 retries |
| Public domain | none | the generated Railway domain, then the customer's domain |
| Variables | `PORT=9095`, `HOST=::` | section 8, secrets as `preserve()` |

Notes on the choices:

- Option names come from the IaC reference (https://docs.railway.com/infrastructure-as-code/reference): `source`, `github(repo, { branch, rootDirectory })`, `build.builder`, `build.dockerfilePath`, `build.watchPatterns`, `preDeploy`, `healthcheck`, `healthcheckTimeout`, `replicas` (a region map), `env`, `preserve()` and generated secrets.
  The restart policy uses the `deploy` block, which the reference shows `railway config pull` writing (`deploy: { preDeployCommand: [...] }`), with the field names of the config as code reference (`restartPolicyType`, `restartPolicyMaxRetries`); the SDK's `DeployConfig` type has the same names.
- Watch patterns are gitignore-style and start at the repository root even when a root directory is set (https://docs.railway.com/builds/build-configuration), so a converter change does not rebuild `app`, an app change does not rebuild the converter, and a change to `docs/` outside the guides or to `.railway/` rebuilds neither.
- The converter's root directory limits what Railway pulls and builds; the app's Dockerfile is at the repo root, so its context is the whole repository, trimmed by `.dockerignore`.
- `SCHEDULE_CONVERTER_URL` is written as `http://${converter.env.RAILWAY_PRIVATE_DOMAIN}:${converter.env.PORT}`, which Railway resolves to `http://schedule-converter.railway.internal:9095`; renaming the service or its port cannot leave the URL stale.
- `APP_URL` is `https://${{RAILWAY_PUBLIC_DOMAIN}}` until the customer's domain exists; then it becomes that domain as a literal.
- `SESSION_SECRET` is generated by Railway once per environment (`${{secret(64)}}`, sealed) and kept on later applies.
  `JOBS_ENCRYPTION_KEY` must be 32 random bytes in canonical base64, which the generator cannot produce, so it is set by hand.
- `SMS_PROVIDER` is `msg91` (backlog E1, since 2026-12-17).
  `MSG91_TEMPLATE_ID` and `MSG91_SENDER_ID` are public and written in the file; `MSG91_AUTH_KEY` is a secret, declared as `preserve()` and set sealed in the dashboard.
  The key's source copy is in AWS Secrets Manager, `prod/Cog/msg91` (us-east-1), field `auth.key`.
  Admins can still sign in with email and password (`ADMIN_PASSWORD` when the tenant is created).
- `EMAIL_PROVIDER` is `none` until an SMTP account exists (backlog F3), so every email job fails and shows as failed.
  To switch later, set it to `smtp` and add `SMTP_URL` and `EMAIL_FROM` to the file as `preserve()`, with their values in the dashboard; the API refuses to start with `smtp` alone.
- The file owns every variable of all four services: a variable set only in the dashboard is deleted by the next apply unless the file declares it (as a value or as `preserve()`), or the project's `variables.ignore` lists it.
- `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=20` is a variable (https://docs.railway.com/deployments/deployment-teardown); Railway's default is 0, so pg-boss would be killed in the middle of its graceful stop (D16).
- Railway checks the healthcheck only during a deploy, from the host `healthcheck.railway.app`, needs a 2xx within the timeout, and uses the service's `PORT` (https://docs.railway.com/deployments/healthchecks).
  The API does no host filtering and listens on the injected `PORT`; the converter's `PORT` is fixed at 9095 so the healthcheck, the private URL and the image default agree.
- Railway sends SIGTERM to the old deployment once the new one is healthy, then SIGKILL after the draining time.
- `TRUST_PROXY=1` assumes one proxy hop at Railway's edge; check it after the first deploy (section 13.8).

### 7.3 What the file cannot hold

Set in the dashboard, and listed in the runbook (section 13.5), because the IaC reference has no option for them:

- Secret values (by design): sealed variables in the dashboard, `preserve()` in the file.
- The generated Railway domain of `app` (the reference says generated domains are not part of the file; custom domains are, with `domains`).
- The pre-deploy timeout (600 seconds).
- Memory limits: about 1 GB for `app`, 768 MB for the converter.

The SDK's types (railway 3.23.1) do have `deploy.preDeployTimeoutSeconds` and `deploy.limitOverride`, but the documentation does not describe them yet; move these two settings into the file once it does.
Run `railway config plan` after changing any of them in the dashboard: a clean plan shows the file and the dashboard agree.

### 7.4 Any other platform

The images assume nothing Railway-specific.
A platform needs to: set the variables in section 8, route HTTP to `PORT` (default 3101, or whatever the platform injects), probe `/api/v1/health`, send SIGTERM and wait at least 15 seconds before SIGKILL, and run the migration command before each release.

## 8. Production environment variables

`app` service.
"Build" marks the one build-time variable; all others are read at run time.
The list was checked against every variable `apps/api/src` reads (through `process.env` and the `env` parameters of the config helpers) on 2026-12-15.
"On Railway" says where the value comes from: the image, Railway itself (injected), `.railway/railway.ts` (file), or the dashboard; "sealed" marks the secrets, which are set as sealed variables and never shown again.

| Name | Required | Example | Used by | On Railway |
|---|---|---|---|---|
| `NODE_ENV` | Yes (set in the image) | `production` | Secure cookies; refuses development SMS and email providers and the development job key. | Image |
| `PORT` | Platform | `3101` (Railway injects its own) | `main.ts`. | Injected |
| `TRUST_PROXY` | Yes behind a proxy | `1` | `main.ts`, login rate limits (ADR 0016). | File |
| `APP_URL` | Yes | `https://pmis.example.com` | Links in notification emails (ADR 0022). | File (reference) |
| `WEB_DIST_DIR` | Set in the image | `/app/apps/web/dist` | Static web serving (section 4.5). | Image |
| `DATABASE_URL` | Yes | `postgres://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:6543/postgres` | API requests and scripts (ADR 0024). | Dashboard, sealed |
| `DIRECT_DATABASE_URL` | Yes on Supabase | `postgres://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres` | pg-boss and migrations; the API refuses to start without it when `DATABASE_URL` is the transaction pooler. | Dashboard, sealed |
| `DATABASE_CA_CERT` | No | `/app/certs/other-ca.pem` | Only for a non-Supabase database with a private CA. | Not set |
| `DATABASE_POOL_MAX` | No | `10` | API pool size (ADR 0024). | Not set |
| `JOBS_POOL_MAX` | No | `3` | pg-boss pool size. | Not set |
| `SESSION_SECRET` | Yes | 64 random characters | Session signing (at least 32 characters). | File (generated, sealed) |
| `JOBS_ENCRYPTION_KEY` | Yes | output of `openssl rand -base64 32` | Seals one-time codes in job payloads (ADR 0020). | Dashboard, sealed |
| `JOBS_WORKERS` | No | `true` | `false` on extra web-only replicas. | Not set |
| `JOBS_POLL_SECONDS` | No | `2` | Idle worker polling. | Not set |
| `S3_ENDPOINT` | Yes unless AWS S3 | `https://<account>.r2.cloudflarestorage.com` | Object storage (ADR 0008). | Dashboard |
| `S3_PUBLIC_ENDPOINT` | No | same as `S3_ENDPOINT` | Host written into signed links. | Not set |
| `S3_REGION` | Yes | `auto` or `ap-south-1` | Object storage. | Dashboard |
| `S3_BUCKET` | Yes | `pmis-files` | Object storage; without it the code falls back to the local development server. | Dashboard |
| `S3_ACCESS_KEY_ID` | Yes | provider key | Object storage. | Dashboard, sealed |
| `S3_SECRET_ACCESS_KEY` | Yes | provider secret | Object storage. | Dashboard, sealed |
| `S3_FORCE_PATH_STYLE` | No | `true` | Defaults to `true` when an endpoint is set. | Not set |
| `EMAIL_PROVIDER` | Yes | `none` (later `smtp`) | Email port (ADR 0020); `none` makes every send fail visibly. | File (`none` for now) |
| `SMTP_URL` | With `smtp` | `smtps://user:pw@smtp.example.com:465` | nodemailer. | Later: dashboard, sealed, and `preserve()` in the file |
| `EMAIL_FROM` | With `smtp` | `Cognecto PMIS <no-reply@example.com>` | Sender; required in production with `smtp`. | Later: dashboard, and `preserve()` in the file |
| `SMS_PROVIDER` | Yes for phone sign-in | `msg91` | One-time codes (ADR 0016); `none` disables phone sign-in, and admins sign in with email and password. | File (`msg91`) |
| `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `MSG91_SENDER_ID` | With `msg91` | provider values | SMS adapter. | `MSG91_AUTH_KEY` sealed in the dashboard (`preserve()`); the template id and sender id plain in the file |
| `MSG91_OTP_VARIABLE` | No | `otp` | Template variable name. | File (`otp`) |
| `DEMO_LOGIN_CODES` | No | `false` | Shows demo tenants' codes on screen; keep `false` in production. | Not set |
| `SCHEDULE_CONVERTER_URL` | Yes for MPP, XER, PMXML | `http://schedule-converter.railway.internal:9095` | Import jobs (ADR 0025). | File (reference) |
| `SCHEDULE_CONVERTER_TIMEOUT_MS` | No | `90000` | Conversion timeout. | Not set |
| `PDF_CONVERTER_URL` | Yes for PDF and photo BOQs | `http://pdf-converter.railway.internal:9097` | Import jobs (ADR 0048); without it such a file cannot be read and the import says so. | File (reference) |
| `PDF_CONVERTER_TIMEOUT_MS` | No | `270000` | Conversion timeout. | Not set |
| `GST_LOOKUP_API_KEY` | For GSTIN lookups | RapidAPI key | Fills a party's details from its GSTIN in the party import (ADR 0035); without it the import works and says the details were not filled. | Dashboard, sealed |
| `GST_LOOKUP_API_HOST` | No | `gst-insights-api.p.rapidapi.com` | The lookup provider's host. | Not set |
| `GST_LOOKUP_TIMEOUT_MS` | No | `20000` | One lookup's timeout. | Not set |
| `GEMINI_API_KEY` | For Cortex Analyst | Gemini key of a paid plan | Answers free questions (ADR 0044); without it only the known questions are answered. | Dashboard, sealed |
| `ASSISTANT_DAILY_TOKEN_BUDGET` | No | See `docs/assistant.md` | The tokens a person may use in 24 hours. | Not set |
| `GUIDES_DIR` | Set in the image | `/app/docs/guides` | Tester guides and, in their `files/` folder, the help samples (ADR 0029). | Image |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | Railway | `20` | SIGTERM to SIGKILL gap. | File |
| `VITE_MAPTILER_KEY` | Build, optional | MapTiler key restricted to the app's domain | Web basemaps; public by nature, baked into the JavaScript. | Dashboard |
| `ADMIN_PASSWORD` | Scripts only | | `create-tenant` and `create-user` for an admin with a password. | In the `railway ssh` command only |
| `STORAGE_DIR` | Scripts only | | `media/backfill.js`, for files stored before ADR 0008. | Not set |
| `CONFIRM_RESET` | Never in production | | `db/reset`, refuses remote databases without it. | Never |
| `PMIS_LOCAL_DEV` | Never in production | | Development defaults in `env.ts`. | Never |

`schedule-converter` service: `PORT` (`9095`), `HOST` (`::` on Railway), `MAX_UPLOAD_MB` (`50`), `MAX_OUTPUT_MB` (`200`), `TIMEOUT_SECONDS` (`60`), `GRACE_SECONDS` (`10`), `MAX_CONCURRENT` (`2`), `QUEUE_WAIT_SECONDS` (`30`), `JAVA_OPTS` (set in the image); none is a secret and none is required.
On Railway the file sets `PORT` and `HOST`; the others keep the image's and the code's defaults.

`pdf-converter` service: `PORT` (`9097`), `HOST` (`::` on Railway), `MAX_UPLOAD_MB` (`20`), `TIMEOUT_SECONDS` (`240`), `MAX_CONCURRENT` (`2`); none is a secret and none is required.
Give it 2 GB of memory.

## 9. Supply chain

- `npm ci` only, always against the committed lockfile; integrity hashes cover the `xlsx` tarball from the SheetJS CDN too.
- No `latest` and no floating major tags: exact versions plus digests for every `FROM`, to be updated by Renovate or Dependabot pull requests (not set up yet, shortcut 120).
- `--ignore-scripts` for the production install, so no package code runs while building the runtime dependencies.
- OCI labels (`title`, `source`, `revision`) on both images (https://github.com/opencontainers/image-spec/blob/main/annotations.md).
- Later, in CI rather than on Railway (shortcut 120): `docker buildx build --sbom=true --provenance=mode=max` (https://docs.docker.com/build/metadata/attestations/sbom/) and a scan with Trivy or Docker Scout that fails on fixable critical findings.

## 10. Open risks

1. Node 22 leaves long-term support on 2027-04-30 (https://nodejs.org/en/about/previous-releases), four months from now (shortcut 116); the move changes only the `NODE_IMAGE` line.
2. `.railway/railway.ts` has been evaluated, type checked and linted with the SDK, but not yet planned against a real Railway project.
   Railway does not document what `preserve()` does for a variable that does not exist yet; the runbook (section 13.4) has a fallback.
3. The file owns every variable: a variable added only in the dashboard disappears on the next apply unless the file declares it.
   Anyone changing variables must change the file, or declare the variable as `preserve()` first.
4. No migration lock (D17, shortcut 114): overlapping deploys or a manual run during a deploy could race.
5. sharp's unused musl and wasm32 builds (about 28 MB) and no jemalloc (shortcut 117); photo processing is light today (about 0.2 s per photo), so measure first.
6. No compression and no security headers on the served web app (shortcut 115); the web bundle (three.js, MapLibre, ECharts) is large, and Railway's edge is not documented to compress.
7. Builds need `registry.npmjs.org` and `cdn.sheetjs.com`; an outage of either fails the build, never the running service.
8. The converter on Railway loses the compose hardening in section 5 (ADR 0030, shortcut 113); accepted for now (decided 2026-12-15, section 13.9).
9. `TRUST_PROXY=1` is an assumption about Railway's edge until verified (section 13.8).
10. Neither Dockerfile may use a cache mount (D12, section 5 item 1, now done for the converter): Railway documents cache mounts only in its `id=s/<service-id>-<path>` form, so a plain one is not portable to it.
11. Region: Railway's nearest region is Singapore, while the database is in Seoul and the bucket in Mumbai; every database round trip from Singapore to Seoul adds tens of milliseconds, and a page makes many.
    Accepted for the hosted development environment (decided 2026-12-15, shortcut 121); production gets a Supabase project and bucket in Singapore (`ap-southeast-1`, backlog A7).
12. The hosted development environment shares the Supabase database and the bucket with local development, which brings these risks:
    - A migration run locally (`npm run db:migrate`, also from a branch) changes the schema under the hosted code before that code is deployed, and the hosted app may fail until the matching code reaches it.
      The reverse holds too: the hosted pre-deploy step migrates the database under a local API on older code.
    - The local API (`npm run dev`) and the hosted API both run pg-boss workers on the same queues in the same `pgboss` schema, so either may take a job the other queued (ADR 0020).
      A schedule conversion queued by the hosted app can be worked by a local API, which calls the local converter (`localhost:9095`); an email job queued by the hosted app can be sent to Mailpit by a local API instead of failing visibly; and a job with a sealed payload fails when the two processes have different `JOBS_ENCRYPTION_KEY` values.
      A local run that should not take hosted jobs sets `JOBS_WORKERS=false` (pg-boss maintenance and the cron scheduler still run in it).
    - Each API brings every queue to its own retry policy at start (ADR 0020), so a branch that changes a policy changes it for the hosted app too.
    - A `db:reset` or `db:seed` run locally also changes what the hosted environment shows, and the seed's demo companies, with their known password, become reachable on the public Railway domain.
13. No email is sent from the hosted environment until an SMTP account exists (`EMAIL_PROVIDER=none`): notification emails fail visibly as jobs, and people see their tasks only in the app.

## 11. Verification plan (local)

All on the local Docker services; nothing touches the shared Supabase project or the shared bucket.

1. Start `docker compose up -d` (Postgres, SeaweedFS, Mailpit) and create a database `pmis_prodcheck` in it.
2. Build both images for the platform Railway uses: `docker buildx build --platform linux/amd64 -t pmis-app:check .` and `docker buildx build --platform linux/amd64 -t pmis-converter:check services/schedule-converter`, then build `app` a second time and confirm every layer up to `COPY . .` is cached; change one file in `apps/web/src` and confirm only `build` and later layers rebuild.
3. Inspect the runtime image: `docker run --rm pmis-app:check sh -c 'id; ls /app /app/apps/api; ls -la /app/node_modules/@pmis; test ! -e /usr/local/bin/npm'`; confirm the user is `node`, there is no `src`, no `test`, no `.env`, no `*.test.js` in `dist`, no `typescript`, `tsx`, `vite` or `react` in `node_modules`, no `docs/samples` and no `e2e`, and `docs/guides/files` holding the sample files the help module lists.
4. Record image sizes with `docker image ls` (target: `app` about 675 MB on disk and about 140 MB compressed, converter under 150 MB).
5. Put both on one user-defined network with the compose services reachable (`--add-host=host.docker.internal:host-gateway`), with an env file that sets `NODE_ENV=production`, `DATABASE_URL` to `pmis_prodcheck` on `host.docker.internal:5440`, the S3 variables for SeaweedFS on port 9010 with `S3_PUBLIC_ENDPOINT=http://localhost:9010`, `EMAIL_PROVIDER=smtp` with Mailpit on port 1035, `SMS_PROVIDER=none`, real-looking `SESSION_SECRET` and `JOBS_ENCRYPTION_KEY`, and `SCHEDULE_CONVERTER_URL=http://converter:9095`.
   Note that `isLocalDatabase` treats only `localhost`, `127.0.0.1` and `::1` as local, so `host.docker.internal` asks for TLS; either run the app container with `--network host` on Linux, or add a test-only CA path, and record which one the check used.
6. Run the migration as the platform would: `docker run --rm --env-file check.env pmis-app:check node apps/api/dist/src/db/migrate.js`; run it a second time and confirm it finds nothing to do (two runs at once are not safe until shortcut 114 is paid back).
7. Create a tenant with `docker run --rm -it --env-file check.env -e ADMIN_PASSWORD=... pmis-app:check node apps/api/dist/src/db/create-tenant.js ...`.
8. Start the converter with the generic hardening flags (`--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --memory 768m -e HOST=::`) and the app with `--read-only`.
9. In a browser at `http://localhost:3101`: the sign-in page loads from the API's origin, a deep link such as `/projects/<id>` reloads into the app, `/api/v1/nope` answers JSON 404, `/assets/*.js` has the one-year immutable header and `index.html` has `no-cache`.
   Sign in as the admin with the password; the `Secure` session cookie is accepted because browsers treat `http://localhost` as a secure context.
10. Upload a photo; check the object and its `thumb.webp` in SeaweedFS and the `media` row in the database.
11. Import the sample `.mpp` and a `.xer` through the import screen; check the batch reaches the mapping step, which proves the job worker, the private call to the converter and the schedule document validation.
12. Trigger an email (a notification) and read it in Mailpit at `http://localhost:8035`; check its link uses `APP_URL`.
13. Graceful shutdown: queue a slow job or start an import, then `docker stop --time 20 <app>`; the log must show Nest shutting down and pg-boss stopping within its 8 seconds (the log lines "Stopping job workers ..." and "Job workers stopped in N ms"), and the exit code must be 0 or 143, not 137.
14. Health: `docker inspect --format '{{.State.Health.Status}}'` turns `healthy`; stopping Postgres turns `/api/v1/health` into 503 and the container `unhealthy`.
15. Repeat steps 2 to 4 with `--platform linux/arm64` once, to be sure the image is not tied to one architecture.
16. On Railway, after the first deploy: the pre-deploy log shows the migration, the healthcheck passes, a redeploy shows SIGTERM handling in the old deployment's log, `req.ip` matches the real client address (confirms `TRUST_PROXY=1`), and an `.mpp` import works over the private network.

## 12. Follow-up documents

- Done: ADR 0030 records the deployment shape (single origin, two images, migrations as a release step, Infrastructure as Code on Railway, the converter's hardening on Railway versus compose).
- Done: shortcuts 113 to 121 and backlog items A6 and A7.
- `CLAUDE.md`: a pointer to the deploy runbook (section 13) and the commands for migrations and operations scripts in the hosted environment.
- ADR 0025: a link to ADR 0030 for the converter's hardening on Railway.

## 13. Deploy runbook

The steps the product owner does once, in order.
Everything is in the Railway and Supabase dashboards except the Railway CLI steps, which run on a developer machine in the repo root.

### 13.1 Before you start

- A Railway account on a paid plan (the free and trial plans cap restarts and resources), with the Railway GitHub app allowed to read `Navitas28/cog-pmis`.
- The Railway CLI, version 5.42.1 or newer (https://docs.railway.com/cli), logged in with `railway login`.
- Access to the existing Supabase project (the one in the repo-root `.env`) and the existing bucket in Mumbai: the hosted development environment shares both with local development (section 13.9).
- No SMTP account is needed yet: email stays off (`EMAIL_PROVIDER=none`) until one exists (backlog F3).
- Optional: a MapTiler key restricted to the app's domain (backlog A5).

### 13.2 Supabase

1. Do not create a new project: the hosted development environment uses the existing Supabase project, the one in the repo-root `.env`, which local development keeps using too (section 13.9).
   It stays in Seoul (`ap-northeast-2`); the latency from Singapore is accepted for now (shortcut 121).
2. Open Connect on the project page and copy two connection strings, with the password filled in:
   - Transaction pooler, port 6543: this is `DATABASE_URL`.
   - Session pooler, port 5432: this is `DIRECT_DATABASE_URL`.
   Do not use the direct connection (`db.<ref>.supabase.co`): it is IPv6-only, and Railway's outbound IPv6 is off unless enabled.
3. Nothing else: the tables and the pg-boss schema already exist, and the first deploy's pre-deploy step applies any newer migrations.
4. The database is shared: a `db:reset` or `db:seed` run locally also changes what the hosted environment shows, and a local migration changes the schema under the hosted code (section 10, risk 12).

### 13.3 Object storage

1. Use the existing private bucket in Mumbai (`ap-south-1`), shared with local development (section 13.9); create one only if none exists yet, with no public access.
2. Create an access key that can read, write, list and delete in that bucket only.
3. Set the bucket's CORS rules for the app's origins (ADR 0008).
   The Railway domain is known after step 13.5; add the customer's domain when it exists.
   For S3 and most S3-compatible providers:

   ```json
   [
     {
       "AllowedOrigins": ["https://<app>.up.railway.app"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Note the endpoint (unset for AWS S3 itself), the region, the bucket name, and the key pair.

### 13.4 Railway project and services

1. In the Railway dashboard, create an empty project named `cog-pmis`.
   Its `production` environment (Railway's default name) is the one to deploy; here it holds the hosted development environment.
2. On the developer machine, in the repo root:

   ```bash
   npm install --prefix .railway
   railway link            # choose the cog-pmis project and the production environment
   railway config plan     # read-only: on an empty project, expect the services schedule-converter, cad-converter, pdf-converter and app
   railway config apply    # confirm the same changes
   ```

   All services start a first build at once.
   The app's first deploy fails at the pre-deploy step because its secrets are not set yet; that is expected and harmless.
3. If the plan refuses `preserve()` for variables that do not exist yet, create the variables of section 13.5 in the dashboard on two empty services named exactly `app` and `schedule-converter`, then plan and apply again.

### 13.5 Variables and settings in the dashboard

On the `app` service, Variables tab, add these and seal the secrets (three-dot menu, Seal; a sealed value can never be read again, so keep it in the password manager):

| Variable | Value | Sealed |
|---|---|---|
| `DATABASE_URL` | Supabase transaction pooler string (13.2) | Yes |
| `DIRECT_DATABASE_URL` | Supabase session pooler string (13.2) | Yes |
| `JOBS_ENCRYPTION_KEY` | output of `openssl rand -base64 32` | Yes |
| `S3_ENDPOINT` | the provider's endpoint, if not AWS S3 | No |
| `S3_REGION` | the bucket's region | No |
| `S3_BUCKET` | the bucket's name | No |
| `S3_ACCESS_KEY_ID` | the key id (13.3) | Yes |
| `S3_SECRET_ACCESS_KEY` | the key secret (13.3) | Yes |
| `VITE_MAPTILER_KEY` | the MapTiler key, or empty | No |

`SESSION_SECRET` is already there, generated and sealed by the apply; the other variables come from the file.
No `SMTP_URL` or `EMAIL_FROM` for now: the file sets `EMAIL_PROVIDER=none` and does not declare them, so a value added in the dashboard would be deleted by the next apply.
When an SMTP account exists, add both to the file as `preserve()` and `EMAIL_PROVIDER` as `smtp`, set them here (`SMTP_URL` sealed), then plan and apply.
If `S3_ENDPOINT` or `VITE_MAPTILER_KEY` is not needed, either set it empty or remove its `preserve()` line from the file, so the file and Railway agree.

On the `app` service, Settings:

1. Networking: Generate Domain, on the port the service listens on (Railway injects `PORT`; the dialog offers it).
   Put this domain into the bucket's CORS rules (13.3).
2. Deploy: Pre-deploy Timeout 600 seconds (the field appears under the pre-deploy command).
3. Resource limits: memory about 1 GB.
4. Check that the values from the file are there: source branch `main`, Dockerfile builder, watch paths, pre-deploy command `node apps/api/dist/src/db/migrate.js`, healthcheck `/api/v1/health`, restart policy On Failure, region Southeast Asia.

On the `schedule-converter` service, Settings:

1. Networking: no public domain; do not generate one.
2. Resource limits: memory 768 MB.
3. Check: root directory `services/schedule-converter`, watch path `/services/schedule-converter/**`, healthcheck `/health`, variables `PORT=9095` and `HOST=::`.

Then run `railway config plan` again: it should report that the configuration is already up to date.

### 13.6 First deploy

1. Deploy the staged changes (Railway shows a Deploy button after variable changes), or push a commit to `main`.
2. Converter: the build log says it uses the Dockerfile, and the deploy turns active once `/health` answers.
3. App: the build log shows the four stages; the pre-deploy log shows the migrations and the pg-boss schema; the deploy turns active once `/api/v1/health` answers 200.
   A failed pre-deploy leaves the old deployment serving; read its log, fix, and deploy again.

### 13.7 First company

Open a shell in the running app container and create the customer's company with its first admin.
The shell runs inside the deployed container, so it should see the service's variables; check with `test -n "$DATABASE_URL" && echo set` before anything else.
Railway's `railway run` does not get sealed values (https://docs.railway.com/variables), so it cannot do this from a laptop.

```bash
railway ssh --service app
# inside the container (/app):
read -rs ADMIN_PASSWORD && export ADMIN_PASSWORD     # at least 8 characters, typed, not echoed
node apps/api/dist/src/db/create-tenant.js --code <code> --name "<company>" \
  --admin-name "<name>" --admin-email <email> --admin-phone <phone>
```

- Add `--test` for a test company, whose users see the help module (ADR 0028).
- `create-user.js` adds people the same way; `delete-tenant.js` needs this interactive shell, because it asks for confirmation.
- The seed (`seed/index.js`) and `reset.js` act on the shared database, so prefer running them locally with `npm run db:seed` or `npm run db:reset`; either way the hosted environment shows the result.
  The seed creates the demo companies with a known password, which the public Railway domain then serves.

### 13.8 Verify

1. Open the Railway domain: the sign-in page loads, and a deep link (for example `/projects`) reloads into the app.
2. `https://<domain>/api/v1/nope` answers a JSON 404; `https://<domain>/api/v1/health` answers 200.
3. Sign in as the admin with email and password.
4. Upload a photo: it shows with its thumbnail (proves storage and CORS).
5. Import a Primavera file through the schedule import screen, for example `services/schedule-converter/src/test/resources/p6/p6-sample.xer` from the repo: it reaches the mapping step (proves the job worker and the private network to the converter).
6. Trigger a notification email: with `EMAIL_PROVIDER=none` its job fails and shows as failed, which proves nothing is dropped silently.
   Once SMTP is set up, the email arrives and its link uses the app's domain (`APP_URL`).
7. `TRUST_PROXY`: fail one sign-in on purpose, then in the Supabase SQL editor run `select ip, created_at from login_failures order by created_at desc limit 1;`.
   The address must be your own public address; if it is a private address of Railway's network, the hop count is wrong.
8. Redeploy the app: the old deployment's log shows the API shutting down and pg-boss stopping before the new one takes over, with no SIGKILL.
9. `railway config plan` reports no changes.

### 13.9 Decisions and open questions for the product owner

Decided on 2026-12-15:

- Region: accepted as it is for now.
  The app runs in Railway's Singapore region, the database stays in Supabase Seoul (`ap-northeast-2`) and the bucket in Mumbai (`ap-south-1`).
  The cross-region latency is accepted (shortcut 121); production gets a Supabase project and bucket in Singapore (`ap-southeast-1`), next to the app (backlog A7).
- The Railway deployment is a hosted development environment, not production.
  It shares the existing Supabase project and bucket with local development; no new project (section 10, risk 12).
- Sign-in: `SMS_PROVIDER=none` until MSG91 was ready (backlog E1).
  Only admins created with a password (`ADMIN_PASSWORD` with `create-tenant.js`, or `create-user.js --role admin`) could sign in; other roles could not sign in at all.
  Since 2026-12-17 `SMS_PROVIDER=msg91`: everyone signs in with a code sent by SMS, except phones of demo companies, which get it on screen (`DEMO_LOGIN_CODES=true`).
- Email: no SMTP account for now, so `EMAIL_PROVIDER=none` and every email job fails visibly.
  To switch later: `EMAIL_PROVIDER=smtp`, plus `SMTP_URL` and `EMAIL_FROM` added to `.railway/railway.ts` as `preserve()` and set in the dashboard (section 13.5).
- Converter isolation: the weaker isolation on Railway (shortcut 113, section 5) is accepted for now.
  Revisit before onboarding customers who are not fully trusted, or when a security review asks.
  The path then is to run the converter on Fly.io machines or Cloud Run with a read-only root filesystem and network locks, called over HTTPS with a shared key.

Still open:

- Which SMTP provider and sender domain, when email is switched on (backlog F3).
- The customer domain, and who manages its DNS.

## 14. The `cad-converter` service (ADR 0037)

- Image: `services/cad-converter/Dockerfile`, built from the repo root because it bundles `packages/shared`; `Dockerfile.dockerignore` beside it keeps the context small. Node 22 on the same pinned base as `app`, `tini` as PID 1, non-root user 10001, production dependencies only (`sharp`, `@mlightcad/libredwg-web`).
- Compose: `cad-converter` on `127.0.0.1:9096`, `read_only`, `tmpfs /tmp`, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, `mem_limit: 2g`, no DNS.
- Railway: a third service in `.railway/railway.ts`, private network only (no domain), `dockerfilePath: services/cad-converter/Dockerfile`, watch patterns `services/cad-converter/**`, `packages/shared/**`, `package.json`, `package-lock.json`; `PORT=9096`, `MAX_HEAP_MB=1536`, `MAX_RSS_MB=1792`, `MAX_CONCURRENT=1`. Set the service's memory limit to 2 GB in the dashboard. `CAD_CONVERTER_URL` on `app` is a reference to its private domain. Like the schedule converter it runs without the compose hardening (shortcut 113).
- Variables of the converter: `PORT` (9096), `TIMEOUT_SECONDS` (120), `MAX_HEAP_MB` (1536), `MAX_RSS_MB` (1792), `MAX_CONCURRENT` (1). Variables of `app`: `CAD_CONVERTER_URL` (optional; without it drawings are not prepared) and `CAD_CONVERTER_TIMEOUT_MS` (150000).
- The `app` image's `.dockerignore` lets in `services/cad-converter/package.json`: `npm ci` needs a manifest for every workspace.
