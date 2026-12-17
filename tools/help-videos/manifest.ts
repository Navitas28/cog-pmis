/**
 * Reading and writing the help video manifest, `docs/guides/videos.json` (packages/shared/src/help-videos.ts), for the
 * render and the publisher.
 */
import { type HelpVideo, type HelpVideoChapter, type HelpVideoManifest, helpVideoManifestSchema } from "@pmis/shared";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const ROOT = path.join(__dirname, "../..");
export const MANIFEST = path.join(ROOT, "docs/guides/videos.json");
/** Rendered videos: `out/videos/3.3-import-boq/` (gitignored). */
export const OUT_ROOT = path.join(ROOT, "out/videos");

export const readManifest = (file = MANIFEST): HelpVideoManifest => helpVideoManifestSchema.parse(JSON.parse(readFileSync(file, "utf8")));

export function writeManifest(manifest: HelpVideoManifest, file = MANIFEST) {
  helpVideoManifestSchema.parse(manifest);
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** The folder name of a video's render: "3.3-import-boq". */
export const videoName = (v: Pick<HelpVideo, "id" | "slug">) => `${v.id}-${v.slug}`;
export const outDirOf = (v: Pick<HelpVideo, "id" | "slug">, root = OUT_ROOT) => path.join(root, videoName(v));

/** The first 16 hex characters of a file's SHA-256: the identity of one render's video file. */
export const fileHash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);

/** What a render produced, written beside the video as `render.json`. */
export interface RenderFacts {
  id: string;
  contentHash: string;
  videoHash: string;
  durationSeconds: number;
  chapters: HelpVideoChapter[];
}

/**
 * A manifest entry with a render's facts. A render of the video already on YouTube keeps the publishing status; any
 * other render waits to be uploaded.
 */
export function withRender(v: HelpVideo, facts: RenderFacts): HelpVideo {
  const onYoutube = v.youtube?.videoHash === facts.videoHash;
  return {
    ...v,
    contentHash: facts.contentHash,
    videoHash: facts.videoHash,
    durationSeconds: facts.durationSeconds,
    chapters: facts.chapters,
    status: onYoutube ? v.status : "rendered",
  };
}
