/**
 * The voice of the help videos: a `VoiceEngine` turns one line of narration into a WAV clip.
 * Clips are cached on disk by a hash of the spoken text (after the lexicon) and the voice; a voice's output is not
 * byte-deterministic, so a cached clip is the canonical take and is never made again for the same line.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { speakable } from "./lexicon";

export interface VoiceEngine {
  /** Names the voice and every setting that changes its sound; part of the cache key. */
  readonly id: string;
  /** A WAV clip of `text`, read as written (the lexicon has already been applied). */
  synthesize(text: string): Promise<Buffer>;
}

/** Google Cloud Text-to-Speech, Chirp 3 HD voices, over REST with an API key. */
export class GoogleChirpVoice implements VoiceEngine {
  readonly id: string;

  constructor(
    private readonly apiKey: string,
    private readonly voice = "en-IN-Chirp3-HD-Kore",
    private readonly speakingRate = 0.92,
  ) {
    this.id = `google-tts:${voice}:rate=${speakingRate}:linear16-24k`;
  }

  async synthesize(text: string) {
    // The API takes at most 5000 bytes of text a request.
    if (Buffer.byteLength(text) > 5000) throw new Error(`A narration line is over 5000 bytes: "${text.slice(0, 60)}..."`);
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(this.apiKey)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: this.voice.slice(0, 5), name: this.voice },
          audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: 24000, speakingRate: this.speakingRate },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { audioContent?: string; error?: { message?: string } };
      if (res.ok && body.audioContent) return Buffer.from(body.audioContent, "base64");
      // Never echo the request: its URL holds the key.
      const refused = `Google Text-to-Speech refused a line (${res.status}): ${body.error?.message ?? "no audio"}`;
      const delay = retryDelayMs(res.status, attempt);
      if (delay === null) throw new Error(refused);
      console.warn(`${refused}; trying again in ${Math.round(delay / 1000)} s (attempt ${attempt} of ${TTS_ATTEMPTS})`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/** Tries of one line before the render gives up: with the waits below, up to four minutes in all. */
const TTS_ATTEMPTS = 8;

/**
 * The wait before trying a refused line again, or null when trying again would not help. The per-minute quota of the
 * voice (429) is shared by every render running at once, as the parallel jobs of the render workflow do; a busy or
 * failing server (5xx) passes too. The wait doubles from 4 s up to a minute, with jitter so the jobs spread out.
 */
export function retryDelayMs(status: number, attempt: number, random = Math.random): number | null {
  if (attempt >= TTS_ATTEMPTS) return null;
  if (status !== 429 && status < 500) return null;
  const base = Math.min(60_000, 4_000 * 2 ** (attempt - 1));
  return Math.round(base / 2 + random() * (base / 2));
}

export interface Clip {
  /** The narration as written, for captions. */
  text: string;
  /** The words sent to the voice. */
  spoken: string;
  file: string;
  durationMs: number;
}

/** Length of an audio file in milliseconds, measured by ffprobe. */
export function audioDurationMs(file: string) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim();
  const seconds = Number(out);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`ffprobe could not measure ${file}`);
  return Math.round(seconds * 1000);
}

/**
 * Voices start and end a clip with up to 0.7 s of silence. Trimmed to a few milliseconds, the voice starts on its mark,
 * its caption with it, and a step holds only as long as the words.
 */
const TRIM = [
  "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.03",
  "areverse",
  "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.06",
  "areverse",
].join(",");

/**
 * The clip for one line of narration. The voice's take is cached as made, keyed by voice, lexicon and words; the
 * trimmed clip the video uses is derived from it, so changing the trim never asks the voice for a new take.
 */
export async function narrate(engine: VoiceEngine, text: string, cacheDir: string): Promise<Clip> {
  const spoken = speakable(text);
  const hash = (parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
  // The spoken words already carry the lexicon, so a rule change that leaves a line's words alone keeps its take.
  const take = path.join(cacheDir, `${hash([engine.id, spoken])}.wav`);
  const file = take.replace(/\.wav$/, `.trim-${hash([TRIM]).slice(0, 8)}.wav`);
  await mkdir(cacheDir, { recursive: true });
  if (!existsSync(take)) {
    const tmp = `${take}.${process.pid}.tmp`;
    await writeFile(tmp, await engine.synthesize(spoken));
    await rename(tmp, take);
  }
  if (!existsSync(file)) {
    const tmp = `${file}.${process.pid}.tmp.wav`;
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", take, "-af", TRIM, tmp]);
    await rename(tmp, file);
  }
  return { text, spoken, file, durationMs: audioDurationMs(file) };
}

/** The engine the videos use, with the key from the environment. */
export function defaultVoice(): VoiceEngine {
  const key = process.env.GOOGLE_TTS_API_KEY;
  if (!key) throw new Error("GOOGLE_TTS_API_KEY is not set: add it to the repo-root .env (docs/generate-video.md, Needed from the product owner)");
  return new GoogleChirpVoice(key);
}
