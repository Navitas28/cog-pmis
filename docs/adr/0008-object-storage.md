# ADR 0008 - Object storage and photos

Date: 2026-12-11. Status: accepted.

## Context

Photos are the evidence behind progress, measurement, quality and snags, and Photon frames will add many more.
Files were kept on the API server's disk (shortcut 3), which cannot scale past one server, has no backup story, and pushes every byte through the API.
Site photos carry when and where they were taken, which the product should use (map pins, photo timelines), and lists need small thumbnails, not 10 MB originals.
The storage layout and upload contract are expensive to change once mobile apps and adapters build against them.

## Decision

- Files live in S3-compatible object storage, reached through the AWS SDK v3, so any provider works: AWS S3, Cloudflare R2, Supabase Storage, or a self-hosted server.
  Local development and tests use SeaweedFS from `docker compose` (MinIO no longer publishes images); production sets the `S3_*` variables below.
- Key layout: `{tenantId}/{projectId}/media/{mediaId}/original.{ext}`, with `thumb.webp` (480 px) and `preview.webp` (1920 px) next to it.
  Keys are built only from server-generated ids, and everything of a project sits under one prefix so it can be removed together.
- `media` is one stored file with its status, keys, size, pixel size, EXIF time and position.
  `media_links` attaches a file to records (`entity_type`, `entity_id`), so one photo can be evidence for every entry of an update without copying bytes.
- Upload is two steps, and bytes never pass through the API:
  1. `POST /projects/:id/media/uploads` with the records and the files' names, sizes and types returns one signed `PUT` link per file (valid 15 minutes).
     The exact byte size is part of the signature, so storage itself refuses a larger file.
  2. `POST /projects/:id/media/complete` makes the server read each file back, check its first bytes (JPEG, PNG or WebP, whatever the browser claimed), read EXIF time and GPS, and render the thumbnail and preview, turned upright and without metadata.
     A bad file is deleted and reported by name; the others of the same upload still complete.
- Files stay `pending` until completed and are invisible until then. Pending files older than 24 hours are removed with their bytes, hourly.
- Downloads: `GET /projects/:id/media/:mediaId?variant=thumb|preview|original` checks access and redirects to a signed link valid 10 minutes.
  The redirect is cacheable privately for a little less than that, so lists do not ask again on every render. The original downloads as an attachment.
- EXIF times without an offset are read in the project's timezone. Implausible times (before 2000 or in the future) and a 0,0 position are ignored.
- Originals are kept exactly as uploaded, with their EXIF data, because they are evidence.

## Configuration

| Variable | Meaning | Default (local) |
|---|---|---|
| `S3_ENDPOINT` | S3 API endpoint; leave unset for AWS S3 itself | `http://localhost:9010` |
| `S3_PUBLIC_ENDPOINT` | Endpoint written into signed links, when browsers reach storage at another address than the API does | same as `S3_ENDPOINT` |
| `S3_REGION` | Region | `us-east-1` |
| `S3_BUCKET` | Bucket | `pmis-files` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Credentials with read, write, list and delete on the bucket | local development keys |
| `S3_FORCE_PATH_STYLE` | `true` for most S3-compatible servers | `true` when an endpoint is set |

The bucket must allow cross-origin `PUT` and `GET` from the web app's origin (CORS), and should not be public.

## Consequences

- Any number of API servers can run; storage scales and is backed up by the provider.
- Browsers need network access to the storage endpoint, which some locked-down customer networks may block; a proxying fallback would be an addition, not a change.
- Image processing happens inside the `complete` request (about 0.2 s per photo). Video, PDF and Photon frames will move it to a background job when they arrive.
- HEIC photos are not accepted yet: phones convert to JPEG when the browser asks for JPEG, and the server would need a HEVC decoder.
- Files from before this decision are moved into the bucket, with thumbnails, by `npm run media:backfill -w @pmis/api`.
