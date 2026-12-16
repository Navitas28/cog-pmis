/**
 * The end screen checklist, `out/videos/end-screens.md`: YouTube's API cannot set end screens, so the product owner
 * sets them in YouTube Studio by hand, one video at a time, from this list (docs/generate-video.md, "End screens").
 *
 * `npm run videos:end-screens` writes it from the manifest; `npm run videos:publish` writes it again after each run.
 */
import type { HelpVideoManifest } from "@pmis/shared";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Brand, loadBrand } from "./brand";
import { OUT_ROOT, readManifest } from "./manifest";
import { playlistTitle, playlistUrl, watchUrl } from "./youtube";

export const studioUrl = (youtubeId: string) => `https://studio.youtube.com/video/${youtubeId}/edit`;

export function endScreensChecklist(manifest: HelpVideoManifest, brand: Brand) {
  const byId = new Map(manifest.videos.map((v) => [v.id, v]));
  const uploaded = manifest.videos.filter((v) => v.youtube);
  const lines = [
    "# End screens to set in YouTube Studio",
    "",
    "YouTube's API cannot set end screens, so each uploaded video gets one by hand.",
    "Written by `npm run videos:end-screens` from docs/guides/videos.json; do not edit, it is written again after each upload.",
    "",
    "For each video: open its Studio link, choose Editor, then End screen.",
    'From the second video on, use "Import from video" and pick a video that already has its end screen: it copies the layout, so only the left slot\'s video changes.',
    "Every end card leaves the last 20 seconds for the end screen; place the elements over the two drawn slots and the circle.",
    "",
  ];
  if (!uploaded.length) lines.push("No video is on YouTube yet.", "");
  for (const v of uploaded) {
    const next = v.next ? byId.get(v.next.id) : undefined;
    const left = !v.next
      ? "Video element: Best for viewer (this is the last video of its series)."
      : next?.youtube
        ? `Video element, "Choose specific video": ${v.next.id} ${v.next.title}, ${watchUrl(next.youtube.id)}`
        : `Video element, "Choose specific video": ${v.next.id} ${v.next.title}, not on YouTube yet; set "Most recent upload" for now and come back once it is.`;
    const playlist = v.youtube?.playlistId ? `${playlistTitle(v, brand)}, ${playlistUrl(v.youtube.playlistId)}` : playlistTitle(v, brand);
    lines.push(
      `## ${v.id} ${v.title}`,
      "",
      `- [ ] Studio: ${studioUrl(v.youtube!.id)}`,
      `- [ ] Left slot: ${left}`,
      `- [ ] Right slot: Playlist element: ${playlist}`,
      "- [ ] Circle: Subscribe element",
      "",
    );
  }
  return lines.join("\n");
}

export function writeEndScreens(manifest = readManifest(), brand = loadBrand()) {
  mkdirSync(OUT_ROOT, { recursive: true });
  const file = path.join(OUT_ROOT, "end-screens.md");
  writeFileSync(file, endScreensChecklist(manifest, brand));
  return file;
}

if (require.main === module) {
  console.log(`Wrote ${writeEndScreens()}`);
}
