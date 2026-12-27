# syntax=docker/dockerfile:1
# CAD converter (ADR 0037): DWG and DXF in, the drawing document out. Node, LibreDWG (as WebAssembly) and sharp.
# Build:  docker build -f services/cad-converter/Dockerfile -t pmis-cad-converter .
#         (the build context is the repo root, because the converter bundles packages/shared; a Dockerfile.dockerignore
#         beside this file keeps the context small)
# Run:    see the cad-converter service in docker-compose.yml (read-only root, tmpfs /tmp, non-root, no capabilities).
# The base image is the one of the app (Dockerfile at the repo root), pinned by tag and by index digest.
ARG NODE_IMAGE=node:22.24.0-trixie-slim@sha256:8aab0e10f343ab58893adc2250a47ec2bd1d3bf0d255e2d971a3045abbaea4e1

# 1. Build: every workspace manifest is listed, because the lockfile names them all.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY services/cad-converter/package.json services/cad-converter/
RUN npm ci --no-audit --no-fund --workspace=@pmis/cad-converter --workspace=@pmis/shared
COPY packages/shared packages/shared
COPY services/cad-converter services/cad-converter
RUN npm run build -w @pmis/cad-converter

# 2. Production dependencies only: sharp and the LibreDWG module. No install scripts run; sharp loads its prebuilt binary.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY services/cad-converter/package.json services/cad-converter/
RUN npm ci --omit=dev --workspace=@pmis/cad-converter --ignore-scripts --no-audit --no-fund

# 3. The runtime: the bundle (which holds @pmis/shared and zod) and its two native or wasm dependencies.
FROM ${NODE_IMAGE} AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production PORT=9096
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/services/cad-converter/package.json services/cad-converter/package.json
COPY --from=build /app/services/cad-converter/dist services/cad-converter/dist
USER 10001:10001
EXPOSE 9096
# --max-old-space-size keeps the server itself small; each derivation runs in a thread with its own cap (MAX_HEAP_MB).
ENTRYPOINT ["/usr/bin/tini", "--", "node", "--max-old-space-size=512", "services/cad-converter/dist/server.js"]
