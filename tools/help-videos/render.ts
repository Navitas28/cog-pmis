/**
 * `npm run videos:render -- 3.3` records and puts together the help video 3.3 of docs/guides/videos.json (the
 * walkthrough step works too: `-- 05`), into the gitignored `out/videos/3.3-import-boq/`:
 * `video.mp4` (1920x1080), `captions.vtt`, `chapters.json`, `thumbnail.png`, `youtube.json` and `marks.json`.
 * It then writes the render's duration, chapters and content hash into the manifest. Rendering never uploads anything;
 * publishing is a separate command.
 *
 * Records on its own end-to-end stack (playwright.config.ts): a fresh `pmis_videos_e2e` database and the
 * `pmis-files-videos-e2e` bucket on the local Docker services, with an API and a web server on ports of their own,
 * so it runs beside `npm run dev` and `npm run e2e`. Never Supabase. E2E_BASE_URL records against a running stack.
 */
import { type HelpVideo, helpVideoManifestSchema } from "@pmis/shared";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { BRAND_FILES, loadBrand, renderBranding } from "./brand";
import { encode, readRecording, type Timeline } from "./encode";
import { GoogleChirpVoice, narrate } from "./voice";
import { introLine, outroLine, youtubeMetadata } from "./youtube";

const ROOT = path.join(__dirname, "../..");
const MANIFEST = path.join(ROOT, "docs/guides/videos.json");

/** Only GOOGLE_TTS_API_KEY is read from the repo-root .env, and only when the environment does not set it. */
function voiceKey() {
  if (process.env.GOOGLE_TTS_API_KEY) return process.env.GOOGLE_TTS_API_KEY;
  // A git worktree has no .env of its own: look in the main checkout too.
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  for (const env of [path.join(ROOT, ".env"), common ? path.join(path.dirname(common), ".env") : ""]) {
    if (!env || !existsSync(env)) continue;
    const line = readFileSync(env, "utf8")
      .split("\n")
      .find((l) => l.startsWith("GOOGLE_TTS_API_KEY="));
    const key = line?.slice("GOOGLE_TTS_API_KEY=".length).trim().replace(/^["']|["']$/g, "");
    if (key) return key;
  }
  return undefined;
}

function readManifest() {
  return helpVideoManifestSchema.parse(JSON.parse(readFileSync(MANIFEST, "utf8")));
}

/** What a render depends on, apart from the app itself: the script, the words and look around it. */
function contentHash(video: HelpVideo) {
  const { contentHash: _h, durationSeconds: _d, chapters: _c, youtubeId: _y, status: _s, ...about } = video;
  const h = createHash("sha256").update(JSON.stringify(about));
  for (const f of [path.join(ROOT, video.script), path.join(__dirname, "lexicon.ts"), ...BRAND_FILES]) h.update(readFileSync(f));
  return h.digest("hex").slice(0, 16);
}

function probe(file: string) {
  return JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-show_chapters", "-of", "json", file]).toString()) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; pix_fmt?: string; avg_frame_rate?: string; channels?: number }[];
    format: { duration: string };
    chapters: unknown[];
  };
}

/** The moov atom must come before the media data, so playback starts before the whole file has downloaded. */
function moovFirst(file: string) {
  const head = readFileSync(file).subarray(0, 1 << 16);
  const moov = head.indexOf("moov");
  const mdat = head.indexOf("mdat");
  return moov >= 0 && (mdat < 0 || moov < mdat);
}

/** Integrated loudness and true peak of the whole file (EBU R128). */
function loudness(file: string) {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" });
  const summary = res.stderr.slice(res.stderr.lastIndexOf("Summary:"));
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]), truePeak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]) };
}

function checks(out: string, t: Timeline) {
  const problems: string[] = [];
  const video = path.join(out, "video.mp4");
  const p = probe(video);
  const v = p.streams.find((s) => s.codec_type === "video");
  const a = p.streams.find((s) => s.codec_type === "audio");
  if (v?.codec_name !== "h264" || v.pix_fmt !== "yuv420p" || v.width !== 1920 || v.height !== 1080 || v.avg_frame_rate !== "30/1") problems.push(`video.mp4: video is ${JSON.stringify(v)}`);
  if (a?.codec_name !== "aac") problems.push("video.mp4: no AAC sound");
  if (p.chapters.length !== t.chapters.length) problems.push(`video.mp4: ${p.chapters.length} chapters, expected ${t.chapters.length}`);
  if (!moovFirst(video)) problems.push("video.mp4: moov atom is not at the start");
  if (Math.abs(Number(p.format.duration) * 1000 - t.durationMs) > 100) problems.push(`video.mp4 lasts ${p.format.duration} s, the timeline ${t.durationMs / 1000} s`);
  const loud = loudness(video);
  if (Math.abs(loud.lufs + 16) > 1) problems.push(`Loudness ${loud.lufs} LUFS, expected -16 plus or minus 1`);
  if (loud.truePeak > -1.5) problems.push(`True peak ${loud.truePeak} dBFS, expected at most -1.5`);
  // YouTube's chapter rules.
  if (t.chapters.length < 3 || t.chapters[0]!.startMs !== 0 || t.chapters.some((c) => c.endMs - c.startMs < 10_000)) problems.push(`Chapters break YouTube's rules: ${JSON.stringify(t.chapters)}`);
  const thumb = statSync(path.join(out, "thumbnail.png")).size;
  if (thumb > 2e6) problems.push(`thumbnail.png is ${(thumb / 1e6).toFixed(1)} MB; YouTube allows 2 MB`);
  const long = readFileSync(path.join(out, "captions.vtt"), "utf8")
    .split("\n")
    .filter((l) => l.length > 42 && !l.includes("-->"));
  if (long.length) problems.push(`Caption lines over 42 characters: ${long.join(" | ")}`);
  // No dead air: from the first line to the outro, no gap over 1.5 s (the end card is silent after its outro by design).
  const silences: string[] = [];
  t.lines.forEach((l, i) => {
    const prev = t.lines[i - 1];
    if (prev && l.atMs - (prev.atMs + prev.clipMs) > 1500) silences.push(`${((l.atMs - prev.atMs - prev.clipMs) / 1000).toFixed(1)} s before "${l.text.slice(0, 40)}"`);
  });
  if (silences.length) problems.push(`Silences over 1.5 s: ${silences.join("; ")}`);
  return { problems, loud };
}

async function main() {
  const which = process.argv[2];
  if (!which) throw new Error("Name the video: npm run videos:render -- 3.3");
  const manifest = readManifest();
  const video = manifest.videos.find((v) => v.id === which || v.guideStep === which);
  if (!video) throw new Error(`No video ${which} in docs/guides/videos.json (use its number, such as 3.3, or its walkthrough step, such as 05)`);
  const name = `${video.id}-${video.slug}`;
  const out = path.join(ROOT, "out/videos", name);

  const key = voiceKey();
  if (!key) throw new Error("GOOGLE_TTS_API_KEY is not set in the environment or the repo-root .env");

  // Ports, database and bucket of the video stack, unless the caller moves them.
  const env = {
    ...process.env,
    GOOGLE_TTS_API_KEY: key,
    E2E_API_PORT: process.env.E2E_API_PORT ?? "3121",
    E2E_WEB_PORT: process.env.E2E_WEB_PORT ?? "5195",
    E2E_DATABASE: process.env.E2E_DATABASE ?? "pmis_videos_e2e",
    E2E_BUCKET: process.env.E2E_BUCKET ?? "pmis-files-videos-e2e",
  };
  const run = spawnSync(process.execPath, [require.resolve("@playwright/test/cli"), "test", "-c", "playwright.videos.config.ts", video.script], { cwd: ROOT, env, stdio: "inherit" });
  if (run.status !== 0) throw new Error(`Recording ${name} failed`);

  const log = await readRecording(out);
  if (log.id !== name) throw new Error(`${video.script} records "${log.id}", but the manifest names it "${name}"`);
  const engine = new GoogleChirpVoice(key);
  const cache = path.join(ROOT, "out/videos/.voice-cache");
  const intro = await narrate(engine, introLine(video), cache);
  const outro = await narrate(engine, outroLine(video), cache);

  const work = path.join(out, ".work");
  const posterFrame = [...log.frames].reverse().find((f) => f.atMs <= log.posterMs) ?? log.frames[0]!;
  const poster = path.join(work, "poster.jpg");
  await copyFile(path.join(work, posterFrame.file), poster);
  const brand = loadBrand();
  const branding = await renderBranding(video, log.chapters.map((c) => c.title), { file: poster, ...log.frameSize }, work, path.join(out, "thumbnail.png"));

  const t = await encode({ out, title: `${video.title} | ${brand.product} ${video.id}`, log, brand: branding, intro, outro });
  // Raw frames go as soon as the video is made; the voice clips stay cached.
  for (const dir of ["frames", "brand/sting", "brand/title", "brand/end"]) rmSync(path.join(work, dir), { recursive: true, force: true });

  const chapters = t.chapters.map((c) => ({ title: c.title, start: c.startMs / 1000, end: c.endMs / 1000 }));
  await writeFile(path.join(out, "chapters.json"), `${JSON.stringify(chapters, null, 2)}\n`);
  const yt = youtubeMetadata(video, brand, t.chapters);
  await writeFile(path.join(out, "youtube.json"), `${JSON.stringify(yt.metadata, null, 2)}\n`);

  const { problems, loud } = checks(out, t);
  problems.push(...yt.problems);

  // The render's facts go into the manifest; the publisher adds the YouTube id.
  const updated = {
    videos: manifest.videos.map((v) =>
      v.id === video.id
        ? { ...v, contentHash: contentHash(video), durationSeconds: Math.round(t.durationMs) / 1000, chapters: t.chapters.map((c) => ({ title: c.title, start: Math.round(c.startMs) / 1000 })), status: v.youtubeId ? v.status : "rendered" }
        : v,
    ),
  };
  helpVideoManifestSchema.parse(updated);
  await writeFile(MANIFEST, `${JSON.stringify(updated, null, 2)}\n`);

  const size = (f: string) => `${(statSync(path.join(out, f)).size / 1e6).toFixed(1)} MB`;
  const chars = t.lines.reduce((n, l) => n + l.spoken.length, 0);
  console.log(`\n${name}: ${(t.durationMs / 1000).toFixed(1)} s, ${t.lines.length} lines, ${chars} characters spoken, ${loud.lufs} LUFS, true peak ${loud.truePeak} dBFS`);
  console.log(`  ${out}/video.mp4 (${size("video.mp4")}), captions.vtt, chapters.json, thumbnail.png (${size("thumbnail.png")}), youtube.json, marks.json`);
  if (problems.length) throw new Error(`The video is not right:\n  ${problems.join("\n  ")}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
