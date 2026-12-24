# syntax=docker/dockerfile:1
# The `app` image: API, web and job workers in one Node process (docs/plans/docker-deployment.md).
# Build:    docker build -t pmis-app .
#           (optional: --build-arg VITE_MAPTILER_KEY=... --build-arg GIT_SHA=$(git rev-parse HEAD))
# Migrate:  docker run --rm --env-file prod.env pmis-app node apps/api/dist/src/db/migrate.js
#           (a release step before each deploy, the pre-deploy command on Railway; never at container start)
# Run:      docker run --env-file prod.env -p 3101:3101 pmis-app

# Every Node stage uses the same image, pinned by tag for reading and by index digest (multi-arch) for reproducibility.
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:8aab0e10f343ab58893adc2250a47ec2bd1d3bf0d255e2d971a3045abbaea4e1

# 1. Manifests only, so both installs stay cached until a package.json or the lockfile changes. Every workspace is
#    listed by name: a forgotten one makes `npm ci` fail, because the lockfile names a workspace with no manifest.
FROM ${NODE_IMAGE} AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY services/cad-converter/package.json services/cad-converter/

# 2. Every dependency, for building. Install scripts stay on: esbuild and SWC check their native binaries in them.
FROM base AS deps
RUN npm ci --no-audit --no-fund

# 3. Only what the API needs at run time, with the @pmis/shared workspace link. No package code runs while installing;
#    sharp loads its prebuilt @img/sharp-* binary without an install script.
FROM base AS prod-deps
RUN npm ci --omit=dev --workspace=@pmis/api --ignore-scripts --no-audit --no-fund

# 4. The source, copied once (.dockerignore keeps out node_modules, builds, tests, secrets and the docs), and the builds.
FROM deps AS build
COPY . .
RUN npm run build -w @pmis/shared && npm run build -w @pmis/api
# Public by nature (it ships in the JavaScript), so a build argument; declared here so a new key rebuilds only the web.
ARG VITE_MAPTILER_KEY
RUN npm run build -w @pmis/web

# 5. The runtime: built outputs and production dependencies only, in the repo layout under /app.
FROM ${NODE_IMAGE} AS runtime
# tini is PID 1: it forwards SIGTERM to Node (graceful pg-boss stop) and reaps zombies, on every platform, unlike
# `docker run --init`. npm, corepack and yarn are not needed at run time and only add attack surface.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
# NO_COLOR: Nest's ConsoleLogger writes plain lines, no ANSI colour codes in platform log viewers such as Railway's.
ENV NODE_ENV=production \
    NO_COLOR=1 \
    WEB_DIST_DIR=/app/apps/web/dist \
    GUIDES_DIR=/app/docs/guides
WORKDIR /app
# Root and workspace manifests plus the production node_modules with the workspace links. The root package.json makes
# /app the repo root for env.ts and holds no secrets. Files stay owned by root: the process cannot change its own code.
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
# Docker, Compose and Swarm use this; Railway, Kubernetes, Cloud Run and ECS probe /api/v1/health themselves.
# The slim image has no curl or wget, so Node's fetch does the request.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3101)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/api/dist/src/main.js"]
# Last, so a new commit changes only the image metadata. Railway passes RAILWAY_GIT_COMMIT_SHA when it is declared.
ARG RAILWAY_GIT_COMMIT_SHA
ARG GIT_SHA=${RAILWAY_GIT_COMMIT_SHA:-unknown}
LABEL org.opencontainers.image.title="cognecto-pmis-app" \
      org.opencontainers.image.description="Cognecto PMIS: API, web app and job workers" \
      org.opencontainers.image.source="https://github.com/Navitas28/cog-pmis" \
      org.opencontainers.image.revision="${GIT_SHA}"
