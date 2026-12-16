/**
 * Draws the branding around a help video (docs/video-branding.md): the logo sting, the title card, one lower third a
 * chapter, the end card and the thumbnail, from `brand/cards.html`, `brand/brand.json` and the video's manifest entry.
 * Motion is CSS animation, paused and stepped frame by frame, so a re-render gives the same frames.
 * The chime is synthesised by ffmpeg, so the channel owns it outright (section 9).
 */
import type { HelpVideo } from "@pmis/shared";
import { chromium, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isPreview } from "./preview";

const ROOT = path.join(__dirname, "../..");
const BRAND_DIR = path.join(__dirname, "brand");
export const BRAND_FILES = [path.join(BRAND_DIR, "brand.json"), path.join(BRAND_DIR, "cards.html")];
const LOGO_DIR = path.join(ROOT, "docs/video-branding/logo");
export const FPS = 30;

export interface Brand {
  product: string;
  channel: { name: string; handle: string; url: string };
  contact: { line: string; email: string; website: string; websiteUrl: string };
  colours: Record<string, string>;
  playlists: Record<string, { name: string; strong: string; soft: string; videos: number }>;
  youtube: { categoryId: string; language: string; everyVideoTags: string[]; hashtags: string[] };
}

export const loadBrand = (): Brand => JSON.parse(readFileSync(path.join(BRAND_DIR, "brand.json"), "utf8")) as Brand;

/** Timings of the parts, in milliseconds (docs/video-branding.md, section 2). */
export const TIMING = {
  stingMs: 2500,
  /** Cross-fade from the sting to the title card, and from the title card to the recording. */
  fadeMs: 400,
  /** Cross-fade into the end card. */
  endFadeMs: 500,
  endCardMs: 20_000,
  /** The title card's own motion starts once its cross-fade is over and is in after 4 parts, 80 ms apart, of 300 ms. */
  titleInMs: 400 + 4 * 80 + 300,
  /** The end card's motion is over after 1.5 s. */
  endInMs: 1500,
  lowerThirdMs: 3500,
};

/** Inter from the web app's own font package, so the cards and the recorded screen use the same font files. */
function fontCss() {
  const dir = path.dirname(require.resolve("@fontsource-variable/inter/index.css", { paths: [path.join(ROOT, "apps/web")] }));
  const css = readFileSync(path.join(dir, "index.css"), "utf8");
  return css.replace(/url\(\.\/files\//g, `url(${pathToFileURL(path.join(dir, "files")).href}/`);
}

interface CardInput {
  card: "sting" | "title" | "lower" | "end" | "thumb" | "phone";
  video: HelpVideo;
  chapter?: { n: number; of: number; title: string };
  /** The phone frame: every chapter, and where the phone screen shows. */
  chapters?: string[];
  slot?: Slot;
  poster?: { url: string; width: number; height: number };
}

async function openCard(page: Page, brand: Brand, input: CardInput, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.goto("about:blank");
  await page.addInitScript((card) => Object.assign(window, { __CARD__: card }), { ...input, brand, logoBase: `${pathToFileURL(LOGO_DIR).href}/` });
  await page.goto(pathToFileURL(path.join(BRAND_DIR, "cards.html")).href);
  await page.addStyleTag({ content: fontCss() });
  await page.waitForFunction(() => document.body.dataset.ready === "true");
  await page.evaluate(() => document.fonts.ready);
  const fontOk = await page.evaluate(() => document.fonts.check('600 32px "Inter Variable"'));
  const problems = JSON.parse((await page.evaluate(() => document.body.dataset.problems)) ?? "[]") as string[];
  if (!fontOk) problems.push("The Inter font did not load on the cards");
  if (problems.length) throw new Error(`The ${input.card} card of ${input.video.id} is not right:\n  ${problems.join("\n  ")}`);
}

/** Screenshots frames 0 to count - 1 of the card's animations, at 30 frames a second. */
async function frames(page: Page, dir: string, count: number) {
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  for (let f = 0; f < count; f++) {
    await page.evaluate((ms) => {
      for (const a of document.getAnimations()) {
        a.pause();
        a.currentTime = ms;
      }
    }, (f * 1000) / FPS);
    const file = path.join(dir, `${String(f).padStart(4, "0")}.png`);
    await page.screenshot({ path: file, animations: "allow" });
    files.push(file);
  }
  return files;
}

/** A box in the pixels of the 1920x1080 video. */
export interface Slot {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where a phone width recording shows in the video (docs/video-branding.md, "Phone width recordings"): 936 px high
 * from y 72, centred at x 960, as wide as the phone's shape gives.
 */
export function phoneSlot(frame: { width: number; height: number }): Slot {
  const height = 936;
  const width = 2 * Math.round((height * frame.width) / frame.height / 2);
  return { x: 960 - width / 2, y: 72, width, height };
}

export interface Branding {
  sting: string[];
  /** Frames of the title card's motion; the last one is held. */
  title: string[];
  end: string[];
  /**
   * One transparent PNG per chapter of the recording: its lower third, or for a phone width recording the whole page
   * around the phone with that chapter marked in the list (`phone` is then the phone screen's place).
   */
  lowers: string[];
  phone?: Slot;
  thumbnail: string;
  chime: string;
  quietChime: string;
}

/**
 * Draws every card of `video` into `work`, and the thumbnail into `thumbnail`.
 * `chapters` are the chapters of the recording, which get a lower third each.
 */
export async function renderBranding(
  video: HelpVideo,
  chapters: string[],
  poster: { file: string; width: number; height: number },
  work: string,
  thumbnail: string,
  options: { phone?: boolean } = {},
): Promise<Branding> {
  const brand = loadBrand();
  const dir = path.join(work, "brand");
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", args: ["--force-color-profile=srgb", "--allow-file-access-from-files"] });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const full = { width: 1920, height: 1080 };

    await openCard(page, brand, { card: "sting", video }, full);
    const sting = await frames(page, path.join(dir, "sting"), Math.round((TIMING.stingMs * FPS) / 1000));

    await openCard(page, brand, { card: "title", video }, full);
    const title = await frames(page, path.join(dir, "title"), Math.ceil((TIMING.titleInMs * FPS) / 1000) + 1);

    await openCard(page, brand, { card: "end", video }, full);
    const end = await frames(page, path.join(dir, "end"), Math.ceil((TIMING.endInMs * FPS) / 1000) + 1);

    const lowers: string[] = [];
    const slot = options.phone ? phoneSlot(poster) : undefined;
    for (const [i, title] of chapters.entries()) {
      const chapter = { n: i + 1, of: chapters.length, title };
      await openCard(page, brand, slot ? { card: "phone", video, chapter, chapters, slot } : { card: "lower", video, chapter }, full);
      const file = path.join(dir, `lower-${i + 1}.png`);
      await page.screenshot({ path: file, omitBackground: true });
      lowers.push(file);
    }

    // thumbCrop is in the pixels of a final recording (1.5 device pixels a CSS pixel, 3 on a phone); a draft records at 1.
    const k = video.thumbCrop;
    const r = isPreview() ? 1 / (options.phone ? 3 : 1.5) : 1;
    const thumbVideo = { ...video, thumbCrop: { x: Math.round(k.x * r), y: Math.round(k.y * r), width: Math.round(k.width * r), height: Math.round(k.height * r) } };
    await openCard(page, brand, { card: "thumb", video: thumbVideo, poster: { url: pathToFileURL(poster.file).href, width: poster.width, height: poster.height } }, { width: 1280, height: 720 });
    await page.screenshot({ path: thumbnail, clip: { x: 0, y: 0, width: 1280, height: 720 } });

    const chime = path.join(dir, "chime.wav");
    const quietChime = path.join(dir, "chime-quiet.wav");
    makeChime(chime, 1);
    makeChime(quietChime, 0.5);
    return { sting, title, end, lowers, phone: slot, thumbnail, chime, quietChime };
  } finally {
    await browser.close();
  }
}

/** Two soft notes (E and B), a short echo and a fade (section 9); `gain` scales it, 0.5 for the end card's. */
function makeChime(file: string, gain: number) {
  const g = (0.5 * gain).toFixed(3);
  execFileSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "aevalsrc='0.22*sin(2*PI*659.25*t)*exp(-3*t)+0.16*gte(t,0.18)*sin(2*PI*987.77*(t-0.18))*exp(-3*(t-0.18))':s=48000:d=2.3",
    "-af", `aecho=0.8:0.6:60|120:0.25|0.12,afade=t=out:st=1.6:d=0.7,volume=${g},aformat=sample_rates=48000:channel_layouts=mono`,
    file,
  ]);
}
