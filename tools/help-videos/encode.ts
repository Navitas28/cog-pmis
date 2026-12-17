/**
 * Puts a help video together (docs/video-branding.md, section 2): the logo sting, the title card while the voice reads
 * the promise, the screen recording (recorder.ts) with a lower third at each chapter, and the 20 second end card with
 * the outro line. Pictures, sound, captions and chapters are all placed from one timeline, built from the recording's
 * mark log, so nothing can drift.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Branding, FPS, TIMING } from "./brand";
import { isPreview, outputSize } from "./preview";
import type { RecordingLog } from "./recorder";
import type { Clip } from "./voice";

/** A narration line on the final timeline. */
export interface Line {
  text: string;
  spoken: string;
  clip: string;
  clipMs: number;
  atMs: number;
}

export interface Chapter {
  title: string;
  startMs: number;
  endMs: number;
}

export interface Timeline {
  titleAtMs: number;
  titleMs: number;
  recordingAtMs: number;
  endAtMs: number;
  /** The end card's quiet chime: 4.5 s into the card, or as a longer outro line ends. */
  endChimeAtMs: number;
  durationMs: number;
  lines: Line[];
  chapters: Chapter[];
  /** Lower thirds: when each starts, on the final timeline. */
  lowerThirds: { file: string; atMs: number }[];
}

/** Introduction, then the recording's chapters; a chapter under 10 seconds joins the one before (YouTube's rule). */
export function chaptersOf(starts: { title: string; startMs: number }[], durationMs: number): Chapter[] {
  const merged: { title: string; startMs: number }[] = [];
  for (const c of starts) {
    const next = starts[starts.indexOf(c) + 1]?.startMs ?? durationMs;
    if (merged.length && next - c.startMs < 10_000) continue;
    merged.push({ ...c });
  }
  // A short last-but-one chapter can still leave the one before it short: fold forward until every chapter is long enough.
  for (let i = merged.length - 1; i > 0; i--) {
    const end = merged[i + 1]?.startMs ?? durationMs;
    if (end - merged[i]!.startMs < 10_000) merged.splice(i, 1);
  }
  merged[0]!.startMs = 0;
  return merged.map((c, i) => ({ title: c.title, startMs: c.startMs, endMs: merged[i + 1]?.startMs ?? durationMs }));
}

/**
 * Where everything goes. The sting runs 2.5 s and cross-fades into the title card; the voice reads the intro 300 ms
 * after the card is in, and the card holds 300 ms after it before cross-fading into the recording. The recording
 * cross-fades into the end card, where the outro line starts as soon as the card is in.
 */
export function timeline(log: RecordingLog, intro: Clip, outro: Clip, lowers: string[]): Timeline {
  const voiceInTitleMs = TIMING.titleInMs + 300;
  const titleAtMs = TIMING.stingMs - TIMING.fadeMs;
  const titleMs = Math.max(4000, voiceInTitleMs + intro.durationMs + 300 + TIMING.fadeMs);
  const recordingAtMs = titleAtMs + titleMs - TIMING.fadeMs;
  const endAtMs = recordingAtMs + log.durationMs - TIMING.endFadeMs;
  const durationMs = endAtMs + TIMING.endCardMs;
  const line = (c: Clip | RecordingLog["marks"][number], atMs: number): Line => ({
    text: c.text,
    spoken: c.spoken,
    clip: "file" in c ? c.file : c.clip,
    clipMs: "durationMs" in c ? c.durationMs : c.clipMs,
    atMs,
  });
  const lines = [
    line(intro, titleAtMs + voiceInTitleMs),
    ...log.marks.map((m) => line(m, recordingAtMs + m.atMs)),
    line(outro, endAtMs + TIMING.endFadeMs),
  ];
  // The voice's takes of the same words differ by a few hundred milliseconds, so the chime waits for a long one.
  const outroEndMs = TIMING.endFadeMs + outro.durationMs;
  if (outroEndMs > 8000) throw new Error(`The outro line takes ${outro.durationMs} ms; the end card names the next video in its first few seconds, so keep it under 7.5 s`);
  const endChimeAtMs = endAtMs + Math.max(4500, outroEndMs);
  const chapters = chaptersOf([{ title: "Introduction", startMs: 0 }, ...log.chapters.map((c) => ({ title: c.title, startMs: recordingAtMs + c.startMs }))], durationMs);
  if (lowers.length !== log.chapters.length) throw new Error("One lower third a chapter of the recording");
  const lowerThirds = log.chapters.map((c, i) => ({ file: lowers[i]!, atMs: recordingAtMs + c.startMs }));
  return { titleAtMs, titleMs, recordingAtMs, endAtMs, endChimeAtMs, durationMs, lines, chapters, lowerThirds };
}

const vttTime = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(t % 1000).padStart(3, "0")}`;
};

const MAX_LINE = 42;

/** Words into lines of at most 42 characters. */
function wrap(words: string[]) {
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= MAX_LINE) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** One cue's words on one line, or on two lines as even as can be; null when they do not fit two lines. */
function twoLines(words: string[]): string | null {
  const text = words.join(" ");
  if (text.length <= MAX_LINE) return text;
  let best: string | null = null;
  let bestLongest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const longest = Math.max(a.length, b.length);
    if (longest <= MAX_LINE && longest < bestLongest) [best, bestLongest] = [`${a}\n${b}`, longest];
  }
  return best;
}

/**
 * Words into caption cues of at most two lines of at most 42 characters (docs/video-series.md, section 8), as few cues
 * as fit and of even length, so no cue is a two-word scrap on screen for half a second.
 */
export function cueTexts(sentence: string): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  for (let k = Math.ceil(wrap(words).length / 2); ; k++) {
    const target = sentence.length / k;
    const chunks: string[][] = [[]];
    let length = 0;
    for (const w of words) {
      if (chunks.length < k && length > 0 && length + w.length / 2 > target * chunks.length) chunks.push([]);
      chunks.at(-1)!.push(w);
      length += w.length + 1;
    }
    const cues = chunks.map(twoLines);
    if (cues.every((c) => c !== null)) return cues as string[];
  }
}

/** Pauses inside a clip, in milliseconds from its start, longest first: where one sentence ends and the next starts. */
function pausesIn(clip: string): { atMs: number; ms: number }[] {
  // silencedetect logs to stderr.
  const res = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", clip, "-af", "silencedetect=noise=-40dB:d=0.12", "-f", "null", "-"], { encoding: "utf8" });
  const pauses: { atMs: number; ms: number }[] = [];
  let start: number | null = null;
  for (const l of res.stderr.split("\n")) {
    const s = /silence_start: ([\d.]+)/.exec(l);
    const e = /silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/.exec(l);
    if (s) start = Number(s[1]) * 1000;
    if (e && start !== null) {
      pauses.push({ atMs: (start + Number(e[1]) * 1000) / 2, ms: Number(e[2]) * 1000 });
      start = null;
    }
  }
  return pauses.sort((a, b) => b.ms - a.ms);
}

/**
 * Captions: each line split into sentences, each sentence starting where the voice pauses before it (measured in the
 * clip), and long sentences split into cues by their share of the characters.
 */
export function captionsOf(lines: Line[]) {
  const cues: string[] = [];
  for (const line of lines) {
    const sentences = line.text.split(/(?<=[.!?])\s+/).filter(Boolean);
    const splitAt = (sentences.length > 1 ? pausesIn(line.clip).slice(0, sentences.length - 1) : []).map((p) => p.atMs).sort((a, b) => a - b);
    // Without a pause for every sentence break, sentences share the clip by their length.
    const total = sentences.reduce((n, s) => n + s.length, 0);
    let acc = 0;
    const bounds = sentences.map((s, i) => {
      const from = i === 0 ? 0 : splitAt.length === sentences.length - 1 ? splitAt[i - 1]! : (acc / total) * line.clipMs;
      acc += s.length;
      const to = i === sentences.length - 1 ? line.clipMs : splitAt.length === sentences.length - 1 ? splitAt[i]! : (acc / total) * line.clipMs;
      return { s, from, to };
    });
    for (const { s, from, to } of bounds) {
      const parts = cueTexts(s);
      const chars = parts.reduce((n, p) => n + p.length, 0);
      let at = from;
      for (const p of parts) {
        const len = ((to - from) * p.length) / chars;
        cues.push(`${vttTime(line.atMs + at)} --> ${vttTime(line.atMs + at + len)}\n${p}`);
        at += len;
      }
    }
  }
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

/** Chapters in ffmpeg's metadata format, for the MP4's own chapter list. */
function ffmetadata(title: string, chapters: Chapter[]) {
  const esc = (s: string) => s.replace(/([=;#\\\n])/g, "\\$1");
  const parts = [";FFMETADATA1", `title=${esc(title)}`];
  for (const c of chapters) parts.push("", "[CHAPTER]", "TIMEBASE=1/1000", `START=${c.startMs}`, `END=${c.endMs}`, `title=${esc(c.title)}`);
  return `${parts.join("\n")}\n`;
}

/** Frames as an ffmpeg concat list, each with how long it shows; the last is listed again, as the demuxer needs. */
function concatList(frames: { file: string; ms: number }[]) {
  const lines = ["ffconcat version 1.0"];
  for (const f of frames) lines.push(`file '${f.file.replace(/'/g, "'\\''")}'`, `duration ${(Math.max(1, f.ms) / 1000).toFixed(6)}`);
  lines.push(`file '${frames.at(-1)!.file.replace(/'/g, "'\\''")}'`);
  return `${lines.join("\n")}\n`;
}

/** Motion frames at 30 a second, then the last one held until `totalMs`. */
const heldFrames = (files: string[], totalMs: number) =>
  files.map((file, i) => ({ file, ms: i < files.length - 1 ? 1000 / FPS : totalMs - ((files.length - 1) * 1000) / FPS }));

function ffmpeg(args: string[]) {
  return execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 26 }).toString();
}

/** The whole soundtrack: chimes and lines at their times, mixed unnormalised, then brought to -16 LUFS in two passes. */
async function soundtrack(t: Timeline, brand: Branding, work: string) {
  const events = [
    { file: brand.chime, atMs: 200 },
    ...t.lines.map((l) => ({ file: l.clip, atMs: l.atMs })),
    { file: brand.quietChime, atMs: t.endChimeAtMs },
  ];
  const seconds = (t.durationMs / 1000).toFixed(3);
  const mix = path.join(work, "mix.wav");
  ffmpeg([
    ...events.flatMap((e) => ["-i", e.file]),
    "-filter_complex",
    [
      ...events.map((e, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono,adelay=${e.atMs}:all=1[a${i}]`),
      `${events.map((_, i) => `[a${i}]`).join("")}amix=inputs=${events.length}:normalize=0:duration=longest,apad=whole_dur=${seconds},atrim=0:${seconds}[aout]`,
    ].join(";"),
    "-map", "[aout]", "-c:a", "pcm_s24le", mix,
  ]);
  // Pass 1 measures, pass 2 applies one gain (linear), so the voice keeps its own dynamics.
  const measure = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", mix, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"], { encoding: "utf8" });
  const json = measure.stderr.slice(measure.stderr.lastIndexOf("{"), measure.stderr.lastIndexOf("}") + 1);
  const m = JSON.parse(json) as { input_i: string; input_tp: string; input_lra: string; input_thresh: string; target_offset: string };
  const program = path.join(work, "program.wav");
  ffmpeg([
    "-i", mix,
    "-af", `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`,
    "-c:a", "pcm_s24le", program,
  ]);
  return program;
}

/** RGB at 1920 by 1080 (1280 by 720 for a draft) and 30 frames a second, the form every part takes before they are joined. */
const size = () => `${outputSize().width}:${outputSize().height}`;
const rgb = () => `fps=${FPS},scale=${size()}:flags=lanczos,format=gbrp,setsar=1`;
/** Chrome paints full-range RGB; the MP4 is tagged BT.709 TV range so colours match in every player. */
const TO_VIDEO = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";
const x264 = () => ["-c:v", "libx264", "-crf", "18", "-preset", isPreview() ? "veryfast" : "slow", "-pix_fmt", "yuv420p", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"];

export interface EncodeInput {
  out: string;
  title: string;
  log: RecordingLog;
  brand: Branding;
  intro: Clip;
  outro: Clip;
}

/** Writes `video.mp4`, `captions.vtt` and `marks.json` into `out`, and returns the timeline. */
export async function encode({ out, title, log, brand, intro, outro }: EncodeInput): Promise<Timeline> {
  const work = path.join(out, ".work");
  const t = timeline(log, intro, outro, brand.lowers);
  const s = (ms: number) => (ms / 1000).toFixed(3);

  const lists = {
    sting: path.join(work, "sting.ffconcat"),
    title: path.join(work, "title.ffconcat"),
    recording: path.join(work, "recording.ffconcat"),
    end: path.join(work, "end.ffconcat"),
  };
  await writeFile(lists.sting, concatList(brand.sting.map((file) => ({ file, ms: 1000 / FPS }))));
  await writeFile(lists.title, concatList(heldFrames(brand.title, t.titleMs)));
  await writeFile(lists.end, concatList(heldFrames(brand.end, TIMING.endCardMs)));
  // Each screencast frame lasts until the next one was painted (frames come only when the screen changes).
  await writeFile(
    lists.recording,
    concatList(log.frames.map((f, i) => ({ file: path.join(work, f.file), ms: (log.frames[i + 1]?.atMs ?? log.durationMs) - f.atMs }))),
  );
  const meta = path.join(work, "chapters.ffmeta");
  await writeFile(meta, ffmetadata(title, t.chapters));
  const program = await soundtrack(t, brand, work);

  const concat = (list: string) => ["-f", "concat", "-safe", "0", "-i", list];
  const firstLower = 4;
  const audioInput = firstLower + t.lowerThirds.length;
  const metaInput = audioInput + 1;
  const inMs = 250;
  const holdEnd = TIMING.lowerThirdMs - inMs;
  // A phone width recording sits in its slot, and the page around it, with the chapter list, changes at each chapter
  // (docs/video-branding.md, "Phone width recordings"); a full-screen recording gets a lower third at each chapter.
  const k = outputSize().width / 1920;
  const slot = brand.phone && { x: Math.round(brand.phone.x * k), y: Math.round(brand.phone.y * k), width: Math.round(brand.phone.width * k), height: Math.round(brand.phone.height * k) };
  const windows = t.lowerThirds.map((l, i) => {
    const at = i === 0 ? 0 : (l.atMs - t.recordingAtMs) / 1000;
    const to = i + 1 < t.lowerThirds.length ? (t.lowerThirds[i + 1]!.atMs - t.recordingAtMs) / 1000 : log.durationMs / 1000;
    return { at, to };
  });
  const lowerInputs = t.lowerThirds.flatMap((l, i) => ["-loop", "1", "-framerate", String(FPS), "-t", slot ? (windows[i]!.to - windows[i]!.at + 0.1).toFixed(3) : s(TIMING.lowerThirdMs), "-i", l.file]);
  // Lower thirds slide in 24 px from the left and fade in, hold, then fade out (docs/video-branding.md, section 5).
  const lowers = t.lowerThirds.map((l, i) => {
    if (slot) {
      const { at, to } = windows[i]!;
      return [
        `[${firstLower + i}:v]scale=${size()},format=rgba,setpts=PTS+${at.toFixed(3)}/TB[l${i}]`,
        `[r${i}][l${i}]overlay=x=0:y=0:eof_action=pass:enable='between(t\\,${at.toFixed(3)}\\,${to.toFixed(3)})',format=gbrp[r${i + 1}]`,
      ].join(";");
    }
    const at = (l.atMs - t.recordingAtMs) / 1000;
    return [
      `[${firstLower + i}:v]scale=${size()},format=rgba,fade=t=in:st=0:d=${inMs / 1000}:alpha=1,fade=t=out:st=${holdEnd / 1000}:d=${inMs / 1000}:alpha=1,setpts=PTS+${at.toFixed(3)}/TB[l${i}]`,
      `[r${i}][l${i}]overlay=x='-24*max(0\\,1-(t-${at.toFixed(3)})/${inMs / 1000})':y=0:eval=frame:eof_action=pass:enable='between(t\\,${at.toFixed(3)}\\,${(at + TIMING.lowerThirdMs / 1000).toFixed(3)})',format=gbrp[r${i + 1}]`,
    ].join(";");
  });
  const recording = slot
    ? `[2:v]fps=${FPS},scale=${slot.width}:${slot.height}:flags=lanczos:in_range=pc,format=gbrp,setsar=1,pad=${size()}:${slot.x}:${slot.y}:color=0xfbfbfd,trim=0:${s(log.durationMs)}[r0]`
    : `[2:v]fps=${FPS},scale=${size()}:flags=lanczos:in_range=pc,format=gbrp,setsar=1,trim=0:${s(log.durationMs)}[r0]`;
  const n = t.lowerThirds.length;
  const graph = [
    `[0:v]${rgb()}[sting]`,
    `[1:v]${rgb()}[title]`,
    recording,
    `[3:v]${rgb()}[end]`,
    ...lowers,
    `[sting][title]xfade=transition=fade:duration=${s(TIMING.fadeMs)}:offset=${s(t.titleAtMs)}[st]`,
    `[st][r${n}]xfade=transition=fade:duration=${s(TIMING.fadeMs)}:offset=${s(t.recordingAtMs)}[str]`,
    `[str][end]xfade=transition=fade:duration=${s(TIMING.endFadeMs)}:offset=${s(t.endAtMs)},${TO_VIDEO}[vout]`,
  ].join(";");

  const video = path.join(out, "video.mp4");
  ffmpeg([
    ...concat(lists.sting),
    ...concat(lists.title),
    ...concat(lists.recording),
    ...concat(lists.end),
    ...lowerInputs,
    "-i", program,
    "-i", meta,
    "-filter_complex", graph,
    "-map", "[vout]", "-map", `${audioInput}:a`, "-map_metadata", String(metaInput), "-map_chapters", String(metaInput),
    ...x264(), "-r", String(FPS), "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-t", s(t.durationMs), "-movflags", "+faststart", video,
  ]);

  await writeFile(path.join(out, "captions.vtt"), captionsOf(t.lines));
  await writeFile(
    path.join(out, "marks.json"),
    JSON.stringify(
      {
        id: log.id,
        title,
        durationMs: t.durationMs,
        parts: { titleAtMs: t.titleAtMs, titleMs: t.titleMs, recordingAtMs: t.recordingAtMs, endAtMs: t.endAtMs },
        lines: t.lines.map(({ clip, ...l }) => ({ ...l, clip: path.basename(clip) })),
        lowerThirds: t.lowerThirds.map((l) => ({ ...l, file: path.basename(l.file) })),
        recording: { durationMs: log.durationMs, posterMs: log.posterMs, marks: log.marks.map(({ clip, ...m }) => ({ ...m, clip: path.basename(clip) })) },
      },
      null,
      2,
    ),
  );
  return t;
}

/** The recording log written by recorder.ts. */
export async function readRecording(out: string) {
  return JSON.parse(await readFile(path.join(out, ".work/recording.json"), "utf8")) as RecordingLog;
}
