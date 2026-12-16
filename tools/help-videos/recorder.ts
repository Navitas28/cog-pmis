/**
 * Records a help video from a script of narrated steps (docs/generate-video.md, decisions 1, 2 and 5).
 *
 * Timeline first: every line is synthesized and measured before recording starts. Each step then logs a mark, acts,
 * waits on real UI state inside its action, and holds only until its line has finished plus a short pause. The mark
 * log places the audio, the captions and the chapters afterwards (encode.ts), so sound cannot drift from picture.
 *
 * Frames come from Playwright's screencast as JPEGs at device pixels, written to disk with their paint time, and
 * are encoded once recording is over, so a busy machine cannot drop frames from the final video.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isPreview } from "./preview";
import { type Clip, defaultVoice, narrate } from "./voice";

/**
 * CSS pixels of the recorded window, and the scale it is drawn at: 1366x768 at 1.5 gives 2049x1152 frames. A draft
 * (preview.ts) records at 1, which is plenty for 720p.
 */
export const VIEWPORT = { width: 1366, height: 768 };
export const SCALE = isPreview() ? 1 : 1.5;
/**
 * A phone held upright, for the site engineer videos of playlist 5 (decided by the product owner): an iPhone-sized
 * screen of 390x844 CSS pixels drawn at 3 device pixels each, framed in the middle of the 1920x1080 video
 * (docs/video-branding.md, "Phone width recordings"). A draft draws it at 1.
 */
export const PHONE_VIEWPORT = { width: 390, height: 844 };
export const PHONE_SCALE = isPreview() ? 1 : 3;
/** The pause after each line before the next step starts. */
const PAUSE_MS = 400;
/** A chapter starts with a pause in the voice while its lower third comes in (docs/video-branding.md, section 11). */
const CHAPTER_PAUSE_MS = 600;
/** Picture before the first chapter and after the last line; the title card and end card cross-fade over them. */
const LEAD_IN_MS = 300;
const TAIL_MS = 700;

export interface StepContext {
  page: Page;
}

export type ScriptEntry =
  | { kind: "chapter"; title: string }
  | { kind: "step"; say: string; act?: (ctx: StepContext) => Promise<void>; poster?: boolean };

/** Starts a chapter: its title goes into the video's chapter list and starts at its first step. */
export const chapter = (title: string): ScriptEntry => ({ kind: "chapter", title });

/**
 * One narrated step: the line is spoken from the moment `act` starts. `act` waits on the UI state the line talks
 * about (locators, never sleeps). `poster` takes the video's poster image once this step's action is done.
 */
export const step = (say: string, act?: (ctx: StepContext) => Promise<void>, options: { poster?: boolean } = {}): ScriptEntry => ({
  kind: "step",
  say,
  act,
  poster: options.poster,
});

export interface VideoDefinition {
  /** File name of the video, for example "05-boq-import". */
  id: string;
  title: string;
  /** Brings the app to the first screen of the video, off camera: sign-in and start data. */
  setup: (page: Page) => Promise<void>;
  script: ScriptEntry[];
  /** Recorded on a phone-sized screen (PHONE_VIEWPORT) and framed by the branding instead of filling the video. */
  phone?: boolean;
}

/** One spoken step on the recorded timeline, in milliseconds from the first frame. */
export interface Mark {
  index: number;
  chapter: string;
  text: string;
  spoken: string;
  clip: string;
  clipMs: number;
  /** When the line starts. */
  atMs: number;
  /** When the step's action had reached the state it waits for. */
  actedMs: number;
  /** When the step ended: after its line and the pause, or after its action if that took longer. */
  endMs: number;
}

export interface RecordingLog {
  id: string;
  title: string;
  /** Chapters in order, each from the start of its pause, in milliseconds from the first frame. */
  chapters: { title: string; startMs: number }[];
  frameSize: { width: number; height: number };
  /** Recorded at phone width: the encoder frames the screen in the middle of the video (encode.ts). */
  phone?: boolean;
  /** Frame files with their paint time in milliseconds from the first frame. */
  frames: { file: string; atMs: number }[];
  durationMs: number;
  posterMs: number;
  marks: Mark[];
}

/** Where a video's files go: `out/videos/<id>/`, with the frames and the log under `.work/`. */
export const outDir = (id: string) => path.join(process.env.HELP_VIDEO_OUT_ROOT ?? path.join(__dirname, "../../out/videos"), id);
export const workDir = (id: string) => path.join(outDir(id), ".work");
export const voiceCacheDir = () => path.join(process.env.HELP_VIDEO_OUT_ROOT ?? path.join(__dirname, "../../out/videos"), ".voice-cache");

/**
 * Points the cursor at an element, so the viewer sees what the line is about, and parks it just after the element's
 * text: the arrow's tip sits 10 px right of the last character, halfway down the first line of text, so the arrow
 * (which points up and left) never covers the words being read. An element without text gets the arrow just below it.
 * The hover is a person's hover, never forced: when the spot lies outside the element, the nearest ancestor that
 * holds it is hovered instead (a forced hover draws Playwright's cursor in the wrong place).
 */
export async function point(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const spot = await locator.evaluate(parkingSpot);
  const target = spot.up ? locator.locator(`xpath=ancestor::*[${spot.up}]`) : locator;
  await target.hover({ position: spot.position });
}

/**
 * Where the cursor rests for `point` (runs in the page): how many levels up the element to hover, and the spot
 * relative to that element's box.
 */
function parkingSpot(el: Element) {
  const box = el.getBoundingClientRect();
  let x: number;
  let y: number;
  if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    // A control's text is its value: measure it in the control's font.
    const style = getComputedStyle(el);
    const text = el instanceof HTMLSelectElement ? (el.selectedOptions[0]?.text ?? "") : el.value || el.placeholder;
    const probe = document.createElement("span");
    for (const p of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "letterSpacing", "fontFeatureSettings"] as const) probe.style[p] = style[p];
    Object.assign(probe.style, { position: "fixed", left: "-9999px", top: "0", whiteSpace: "pre" });
    probe.textContent = text;
    document.body.append(probe);
    const end = parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) + probe.getBoundingClientRect().width;
    probe.remove();
    // Room between the text and the control's arrow: rest there; a snug control gets the arrow just below its text.
    const room = end + 10 <= box.width - 28;
    x = box.left + (room ? end + 10 : Math.min(end, box.width) - 6);
    y = room ? box.top + box.height / 2 : box.bottom + 4;
  } else {
    // The rectangles of the element's visible words, line by line (not of its empty decoration elements).
    const lines: DOMRect[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      lines.push(...[...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0));
    }
    if (lines.length) {
      const top = Math.min(...lines.map((r) => r.top));
      const first = lines.filter((r) => Math.abs(r.top - top) < 4);
      // The last character of the first line, then 10 px of air; text cut off with an ellipsis ends at the box.
      x = Math.min(box.right, Math.max(...first.map((r) => r.right))) + 10;
      y = top + first[0]!.height / 2;
    } else {
      x = box.left + Math.min(box.width / 2, 24);
      y = box.bottom + 6;
    }
  }
  // The element itself, or the nearest ancestor that holds the spot and what is drawn there, so the hover's own
  // check (that the pointer lands on the element) passes.
  const hit = document.elementFromPoint(x, y);
  let up = 0;
  for (let at: Element | null = el; at && hit; at = at.parentElement, up++) {
    const r = at.getBoundingClientRect();
    if (at.contains(hit) && x > r.left + 1 && x < r.right - 1 && y > r.top + 1 && y < r.bottom - 1) {
      return { up, position: { x: Math.round(x - r.left), y: Math.round(y - r.top) } };
    }
  }
  return { up: 0, position: { x: Math.round(Math.min(x - box.left, box.width - 2)), y: Math.round(Math.min(y - box.top, box.height - 2)) } };
}

/** Scrolls an element to the middle of the screen smoothly, as a person would, and waits until the page is still. */
export async function scrollTo(locator: Locator) {
  await locator.evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  let last = Number.NaN;
  await expect
    .poll(
      async () => {
        const top = await locator.evaluate((el) => el.getBoundingClientRect().top);
        const still = top === last;
        last = top;
        return still;
      },
      { message: "the page stops scrolling", intervals: [120] },
    )
    .toBe(true);
}

/** Scrolls a scrolling box all the way to the right smoothly, and waits until it is still. */
export async function scrollRight(box: Locator) {
  await box.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "smooth" }));
  let last = Number.NaN;
  await expect
    .poll(
      async () => {
        const left = await box.evaluate((el) => el.scrollLeft);
        const still = left === last && left > 0;
        last = left;
        return still;
      },
      { message: "the box stops scrolling", intervals: [120] },
    )
    .toBe(true);
}

/**
 * Registers the Playwright test that records `video`. Its narration is synthesized first, then the setup runs, then
 * the script is recorded.
 */
export function defineVideo(video: VideoDefinition) {
  const viewport = video.phone ? PHONE_VIEWPORT : VIEWPORT;
  const scale = video.phone ? PHONE_SCALE : SCALE;
  // The scale factor is a launch option, so a phone video gets a browser of its own (a worker-scoped option).
  if (video.phone) test.use({ viewport, deviceScaleFactor: scale, launchOptions: { args: [`--force-device-scale-factor=${scale}`, "--force-color-profile=srgb"] } });
  test(video.id, async ({ page }) => {
    test.setTimeout(15 * 60_000);
    const work = workDir(video.id);
    const framesDir = path.join(work, "frames");
    await rm(work, { recursive: true, force: true });
    await mkdir(framesDir, { recursive: true });

    // 1. Narration first: every clip and its length is known before anything is recorded.
    const engine = defaultVoice();
    const clips = new Map<ScriptEntry, Clip>();
    for (const entry of video.script) {
      if (entry.kind === "step" && entry.say.trim()) clips.set(entry, await narrate(engine, entry.say, voiceCacheDir()));
    }

    // 2. Start state, off camera.
    await page.addInitScript(CLICK_RING);
    await page.addInitScript(NO_SPELLCHECK);
    await video.setup(page);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"')), "the Inter font is loaded").toBe(true);

    // 3. Playwright draws the pointer moving to each action; its action titles show locators, so they are hidden.
    // Its click decorations fade too fast to see, so clicks get a ring of their own (CLICK_RING).
    await page.screencast.showActions({ cursor: "pointer", duration: 900, style: { title: "display: none" } });

    const frames: { file: string; ts: number }[] = [];
    const writes: Promise<void>[] = [];
    let firstFrame: ((size: { width: number; height: number }) => void) | undefined;
    const firstFrameSize = new Promise<{ width: number; height: number }>((resolve) => (firstFrame = resolve));
    await page.screencast.start({
      size: { width: Math.round(viewport.width * scale), height: Math.round(viewport.height * scale) },
      quality: 90,
      onFrame: ({ data, timestamp }) => {
        const file = path.join(framesDir, `${String(frames.length).padStart(6, "0")}.jpg`);
        frames.push({ file, ts: timestamp });
        writes.push(writeFile(file, data));
        if (frames.length === 1) firstFrame?.(jpegSize(data));
      },
    });

    // Fail fast when frames come at CSS pixels: the text would be soft in the 1080p video.
    const size = await firstFrameSize;
    if (size.width < viewport.width * scale - 2) {
      throw new Error(`Screencast frames are ${size.width}x${size.height}, not device pixels: launch Chrome with --force-device-scale-factor=${scale}`);
    }
    const t0 = frames[0]!.ts;
    const now = () => Math.round(Date.now() - t0);
    const hold = async (untilMs: number) => {
      const wait = untilMs - now();
      if (wait > 0) await page.waitForTimeout(wait);
    };

    // 4. The script.
    await hold(LEAD_IN_MS);
    const marks: Mark[] = [];
    const chapters: RecordingLog["chapters"] = [];
    let chapterTitle = video.title;
    let posterMs = -1;
    for (const entry of video.script) {
      if (entry.kind === "chapter") {
        chapterTitle = entry.title;
        chapters.push({ title: entry.title, startMs: now() });
        await hold(now() + CHAPTER_PAUSE_MS);
        continue;
      }
      const clip = clips.get(entry);
      const atMs = now();
      await entry.act?.({ page });
      const actedMs = now();
      if (entry.poster) posterMs = actedMs + 300;
      await hold(atMs + (clip ? clip.durationMs + PAUSE_MS : 0));
      if (clip) {
        marks.push({ index: marks.length, chapter: chapterTitle, text: clip.text, spoken: clip.spoken, clip: clip.file, clipMs: clip.durationMs, atMs, actedMs, endMs: now() });
      }
    }
    await hold(now() + TAIL_MS);
    const durationMs = now();
    await page.screencast.stop();
    await Promise.all(writes);

    const log: RecordingLog = {
      id: video.id,
      title: video.title,
      chapters,
      frameSize: size,
      phone: video.phone ?? false,
      frames: frames.map((f) => ({ file: path.relative(work, f.file), atMs: f.ts - t0 })),
      durationMs,
      posterMs: posterMs >= 0 ? posterMs : Math.round(durationMs / 2),
      marks,
    };
    await writeFile(path.join(work, "recording.json"), JSON.stringify(log, null, 2));
  });
}

/**
 * A ring in the app's violet that grows and fades where the pointer goes down, so every click is seen. Runs in the
 * page before its own scripts; it listens only, and its ring takes no pointer events.
 */
const CLICK_RING = () => {
  addEventListener(
    "pointerdown",
    (e) => {
      const ring = document.createElement("div");
      ring.setAttribute("aria-hidden", "true");
      ring.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;pointer-events:none;z-index:2147483647;background:rgba(91,80,232,.18);box-shadow:0 0 0 3px rgba(91,80,232,.85);`;
      document.documentElement.append(ring);
      ring.animate([{ transform: "scale(.45)", opacity: 1 }, { transform: "scale(1)", opacity: 1, offset: 0.35 }, { transform: "scale(1.25)", opacity: 0 }], { duration: 750, easing: "ease-out" }).finished.then(() => ring.remove());
    },
    true,
  );
};

/**
 * No red spelling underlines under typed names ("Mayurika"): the browser's spell check is the viewer's own setting,
 * not the product's, so every field is left unchecked in the recording. Runs in the page before its own scripts.
 */
const NO_SPELLCHECK = () => {
  addEventListener(
    "focusin",
    (e) => {
      if (e.target instanceof HTMLElement) e.target.spellcheck = false;
    },
    true,
  );
};

/** Width and height of a JPEG, from its start-of-frame segment. */
function jpegSize(data: Buffer) {
  let i = 2;
  while (i < data.length) {
    if (data[i] !== 0xff) break;
    const marker = data[i + 1]!;
    const length = data.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  throw new Error("A screencast frame is not a readable JPEG");
}
