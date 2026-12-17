/**
 * `npm run videos:publish -- 3.3 [3.4 ...]` or `npm run videos:publish -- --next 4 [--from-release]` puts rendered help
 * videos on the Cognecto YouTube channel, always private (docs/generate-video.md, decision 7, and ADR 0031). The
 * product owner makes them public by hand in YouTube Studio.
 *
 * For each video, one step after the other, each recorded in docs/guides/videos.json as soon as it is done, so a
 * stopped run carries on where it stopped and never uploads the same video file twice:
 *   1. the series playlist is found by its title or made (private),
 *   2. uploaded: videos.insert as a resumable upload, with title, description (chapters, links), tags and settings,
 *   3. captions: captions.insert from captions.vtt,
 *   4. thumbnail: thumbnails.set from thumbnail.png,
 *   5. in-playlist: playlistItems.insert at its place in the series.
 * Then every uploaded video whose description has changed is updated (videos.update): a description links to the
 * next, previous and first-to-watch videos once they are on YouTube.
 * A new render of a video already on YouTube (another video hash) is uploaded as a new video, since YouTube cannot
 * replace a video's file; the old one leaves the playlist, and is made unlisted if it was public, so old links work.
 *
 * The daily quota is 10,000 units and a video takes about 2,150, so about 4 videos a day. When YouTube says the
 * quota is used up, or today's units (out/videos/youtube-units.jsonl) leave too little for the next video, the run
 * stops cleanly with exit code 75, which the upload workflow takes as "done for today".
 *
 * `--next <n>` takes the first n videos of the manifest that still need publishing. `--from-release` first downloads
 * them from the draft GitHub releases the render workflow fills ("help-videos-<date>", one `<id>-<slug>.<hash>.tar`
 * a video), with `gh`.
 */
import { HELP_VIDEO_STATUSES, type HelpVideo, type HelpVideoManifest, type HelpVideoStatus } from "@pmis/shared";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Brand, loadBrand } from "./brand";
import { writeEndScreens } from "./end-screens";
import { fileHash, OUT_ROOT, outDirOf, type RenderFacts, readManifest, videoName, withRender, writeManifest } from "./manifest";
import { credentials, DAILY_UNITS, QuotaExhausted, UNITS, YouTube } from "./youtube-api";
import { type DescriptionLinks, playlistTitle, playlistUrl, watchUrl, youtubeMetadata } from "./youtube";

/** Exit code of a run stopped by the daily quota: the rest carries on tomorrow (EX_TEMPFAIL). */
export const EXIT_QUOTA = 75;
const UNITS_LOG = path.join(OUT_ROOT, "youtube-units.jsonl");

const at = (s: HelpVideoStatus) => HELP_VIDEO_STATUSES.indexOf(s);
const isOnYoutube = (v: HelpVideo) => !!v.youtube && at(v.status) >= at("uploaded");

/** Whether a video has publishing work left: a render not on YouTube yet, or steps not done. */
export const needsPublishing = (v: HelpVideo) => v.status !== "planned" && !!v.videoHash && (v.youtube?.videoHash !== v.videoHash || v.status !== "in-playlist");

/** Units the rest of a video's steps take, with room for the description updates of its neighbours. */
export function unitsLeft(v: HelpVideo) {
  const upload = v.youtube?.videoHash !== v.videoHash;
  const s = upload ? 0 : at(v.status);
  return (
    UNITS["playlists.list"] +
    (upload ? UNITS["videos.insert"] : 0) +
    (s <= at("uploaded") ? UNITS["captions.insert"] : 0) +
    (s <= at("captions") ? UNITS["thumbnails.set"] : 0) +
    (s <= at("thumbnail") ? UNITS["playlistItems.list"] + UNITS["playlistItems.insert"] : 0) +
    3 * UNITS["videos.update"]
  );
}

/** The calendar day YouTube's quota counts by: it resets at midnight Pacific time. */
export const quotaDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);

function unitsSpentToday() {
  if (!existsSync(UNITS_LOG)) return 0;
  const today = quotaDay();
  return readFileSync(UNITS_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { day: string; units: number })
    .filter((r) => r.day === today)
    .reduce((n, r) => n + r.units, 0);
}

const hashOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

interface Args {
  ids: string[];
  next: number | null;
  fromRelease: boolean;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { ids: [], next: null, fromRelease: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--next") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) throw new Error("--next needs a number of videos, such as --next 4");
      args.next = n;
    } else if (a === "--from-release") args.fromRelease = true;
    else if (/^\d{1,2}\.\d{1,2}$/.test(a)) args.ids.push(a);
    else throw new Error(`Unknown argument "${a}". Use: npm run videos:publish -- 3.3 [3.4 ...] | --next <n> [--from-release]`);
  }
  if (!args.ids.length && args.next === null) throw new Error("Name the videos (npm run videos:publish -- 3.3) or how many to take (--next 4)");
  if (args.ids.length && args.next !== null) throw new Error("Name the videos or use --next, not both");
  return args;
}

class Publisher {
  private readonly playlists = new Map<string, string>();

  constructor(
    private manifest: HelpVideoManifest,
    private readonly brand: Brand,
    private readonly yt: YouTube,
  ) {}

  get videos() {
    return this.manifest.videos;
  }

  private video(id: string) {
    return this.manifest.videos.find((v) => v.id === id)!;
  }

  /** Records a step in the manifest at once, so a stopped run knows it was done. */
  private save(id: string, patch: Partial<HelpVideo>) {
    this.manifest = { videos: this.manifest.videos.map((v) => (v.id === id ? { ...v, ...patch } : v)) };
    writeManifest(this.manifest);
    return this.video(id);
  }

  /** Title, description and tags with the links known now, and the upload settings. Always private. */
  metadata(v: HelpVideo, playlistId: string | null) {
    const byId = (id: string) => this.manifest.videos.find((o) => o.id === id);
    const previous = this.manifest.videos.find((o) => o.next?.id === v.id);
    const links: DescriptionLinks = {
      video: (id) => {
        const o = byId(id);
        return o && isOnYoutube(o) ? watchUrl(o.youtube!.id) : null;
      },
      playlist: playlistId ? playlistUrl(playlistId) : null,
      previous: previous ? { id: previous.id, title: previous.title } : null,
    };
    const { metadata, problems } = youtubeMetadata(
      v,
      this.brand,
      v.chapters.map((c) => ({ title: c.title, startMs: Math.round(c.start * 1000) })),
      links,
    );
    if (problems.length) throw new Error(`The YouTube text of ${v.id} is not right:\n  ${problems.join("\n  ")}`);
    const snippet = {
      title: metadata.title,
      description: metadata.description,
      tags: metadata.tags,
      categoryId: metadata.categoryId,
      defaultLanguage: metadata.defaultLanguage,
      defaultAudioLanguage: metadata.defaultAudioLanguage,
    };
    const status = {
      privacyStatus: "private",
      selfDeclaredMadeForKids: false,
      embeddable: metadata.embeddable,
      license: metadata.license,
      containsSyntheticMedia: metadata.containsSyntheticMedia,
    } as const;
    return { snippet, status, notifySubscribers: metadata.notifySubscribers, captions: metadata.captions, hash: hashOf(snippet) };
  }

  /** The series playlist by its title, made private when it is not there yet. */
  async playlist(v: HelpVideo): Promise<string> {
    const title = playlistTitle(v, this.brand);
    const known = this.playlists.get(title);
    if (known) return known;
    if (!this.playlists.size) {
      let pageToken: string | undefined;
      do {
        const page = await this.yt.get<{ items: { id: string; snippet: { title: string } }[]; nextPageToken?: string }>("playlists.list", "playlists", { part: "snippet", mine: true, maxResults: 50, pageToken });
        for (const p of page.items) if (!this.playlists.has(p.snippet.title)) this.playlists.set(p.snippet.title, p.id);
        pageToken = page.nextPageToken;
      } while (pageToken);
      const found = this.playlists.get(title);
      if (found) return found;
    }
    const pl = this.brand.playlists[String(v.playlist)]!;
    const made = await this.yt.call<{ id: string }>("playlists.insert", "POST", "https://www.googleapis.com/youtube/v3/playlists", {
      query: { part: "snippet,status" },
      json: {
        snippet: { title, description: `${pl.name}: short videos on ${this.brand.product}, in order. ${this.brand.contact.line}.`, defaultLanguage: this.brand.youtube.language },
        // Private like the videos; the product owner makes it public at launch.
        status: { privacyStatus: "private" },
      },
    });
    console.log(`  made the private playlist "${title}"`);
    this.playlists.set(title, made.id);
    return made.id;
  }

  async publish(id: string) {
    let v = this.video(id);
    const out = outDirOf(v);
    const file = (f: string) => path.join(out, f);
    if (!existsSync(file("video.mp4"))) throw new Error(`${videoName(v)} is not rendered here: run npm run videos:render -- ${v.id}, or add --from-release`);
    if (fileHash(file("video.mp4")) !== v.videoHash) throw new Error(`out/videos/${videoName(v)}/video.mp4 is not the render the manifest records (${v.videoHash}); render it again`);
    console.log(`${v.id} ${v.title}`);
    const playlistId = await this.playlist(v);

    if (v.youtube?.videoHash !== v.videoHash) {
      const meta = this.metadata(v, playlistId);
      // The upload session is kept beside the video, never in the manifest, so a broken upload resumes.
      const sessionFile = file(".upload-session.json");
      const saved = existsSync(sessionFile) ? (JSON.parse(readFileSync(sessionFile, "utf8")) as { uri: string; videoHash: string }) : null;
      let progress = -1;
      const onProgress = (sent: number, size: number) => {
        const pct = Math.floor((sent / size) * 10) * 10;
        if (pct > progress) console.log(`  uploading ${pct}%`);
        progress = pct;
      };
      let uploaded = saved?.videoHash === v.videoHash ? await this.yt.finishUpload(saved.uri, file("video.mp4"), onProgress) : null;
      if (!uploaded) {
        const uri = await this.yt.startUpload(file("video.mp4"), { snippet: meta.snippet, status: meta.status }, { part: "snippet,status", notifySubscribers: meta.notifySubscribers });
        writeFileSync(sessionFile, JSON.stringify({ uri, videoHash: v.videoHash }), { mode: 0o600 });
        uploaded = await this.yt.finishUpload(uri, file("video.mp4"), onProgress);
        if (!uploaded) throw new Error("YouTube dropped the upload session just after it was made; run again");
      }
      const replaced = v.youtube ? [...v.youtube.replaced, v.youtube.id] : [];
      v = this.save(v.id, { youtube: { id: uploaded.id, videoHash: v.videoHash!, playlistId, playlistItemId: null, metadataHash: meta.hash, replaced }, status: "uploaded" });
      rmSync(sessionFile, { force: true });
      console.log(`  uploaded, private: ${watchUrl(uploaded.id)}`);
    }

    if (v.status === "uploaded") {
      const { captions } = this.metadata(v, playlistId);
      await this.yt.insertCaption(v.youtube!.id, readFileSync(file("captions.vtt")), captions.language, captions.name);
      v = this.save(v.id, { status: "captions" });
      console.log(`  captions: ${captions.name} (${captions.language})`);
    }

    if (v.status === "captions") {
      await this.yt.setThumbnail(v.youtube!.id, readFileSync(file("thumbnail.png")));
      v = this.save(v.id, { status: "thumbnail" });
      console.log("  thumbnail set");
    }

    if (v.status === "thumbnail") {
      const itemId = await this.intoPlaylist(v, playlistId);
      v = this.save(v.id, { youtube: { ...v.youtube!, playlistId, playlistItemId: itemId }, status: "in-playlist" });
      console.log(`  in the playlist "${playlistTitle(v, this.brand)}"`);
    }
  }

  /**
   * Puts the video in its playlist after the videos of the series before it. Earlier uploads of the same video leave
   * the playlist, and public ones are made unlisted, so links to them still play.
   */
  private async intoPlaylist(v: HelpVideo, playlistId: string): Promise<string> {
    const items: { id: string; snippet: { resourceId: { videoId: string } } }[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.yt.get<{ items: typeof items; nextPageToken?: string }>("playlistItems.list", "playlistItems", { part: "snippet", playlistId, maxResults: 50, pageToken });
      items.push(...page.items);
      pageToken = page.nextPageToken;
    } while (pageToken);
    const replaced = new Set(v.youtube!.replaced);
    for (const item of items.filter((i) => replaced.has(i.snippet.resourceId.videoId))) {
      await this.yt.call("playlistItems.delete", "DELETE", "https://www.googleapis.com/youtube/v3/playlistItems", { query: { id: item.id } });
    }
    if (replaced.size) await this.unlistReplaced([...replaced]);
    const left = items.filter((i) => !replaced.has(i.snippet.resourceId.videoId));
    const there = left.find((i) => i.snippet.resourceId.videoId === v.youtube!.id);
    if (there) return there.id;
    // Its place: after every item that is a video earlier in the manifest.
    const order = this.manifest.videos.map((o) => o.youtube?.id);
    const mine = order.indexOf(v.youtube!.id);
    const position = left.filter((i) => {
      const k = order.indexOf(i.snippet.resourceId.videoId);
      return k >= 0 && k < mine;
    }).length;
    const made = await this.yt.call<{ id: string }>("playlistItems.insert", "POST", "https://www.googleapis.com/youtube/v3/playlistItems", {
      query: { part: "snippet" },
      json: { snippet: { playlistId, position, resourceId: { kind: "youtube#video", videoId: v.youtube!.id } } },
    });
    return made.id;
  }

  private async unlistReplaced(ids: string[]) {
    const list = await this.yt.get<{ items: { id: string; status: Record<string, unknown> & { privacyStatus: string } }[] }>("videos.list", "videos", { part: "status", id: ids.join(",") });
    for (const old of list.items.filter((o) => o.status.privacyStatus === "public")) {
      const { uploadStatus: _u, failureReason: _f, rejectionReason: _r, publishAt: _p, madeForKids: _m, ...keep } = old.status;
      await this.yt.call("videos.update", "PUT", "https://www.googleapis.com/youtube/v3/videos", { query: { part: "status" }, json: { id: old.id, status: { ...keep, privacyStatus: "unlisted" } } });
      console.log(`  the earlier upload ${old.id} is now unlisted`);
    }
  }

  /** Updates the title, description and tags of every uploaded video whose text has changed, such as a new link. */
  async syncDescriptions() {
    for (const v of this.manifest.videos.filter(isOnYoutube)) {
      const meta = this.metadata(v, v.youtube!.playlistId);
      if (meta.hash === v.youtube!.metadataHash) continue;
      await this.yt.call("videos.update", "PUT", "https://www.googleapis.com/youtube/v3/videos", { query: { part: "snippet" }, json: { id: v.youtube!.id, snippet: meta.snippet } });
      this.save(v.id, { youtube: { ...v.youtube!, metadataHash: meta.hash } });
      console.log(`${v.id}: description updated with the links known now`);
    }
  }
}

/** Takes a render's facts (render.json, from a draft release) into the manifest, when its video file matches. */
function takeRenders(manifest: HelpVideoManifest): HelpVideoManifest {
  return {
    videos: manifest.videos.map((v) => {
      const out = outDirOf(v);
      if (!existsSync(path.join(out, "render.json")) || !existsSync(path.join(out, "video.mp4"))) return v;
      const facts = JSON.parse(readFileSync(path.join(out, "render.json"), "utf8")) as RenderFacts;
      if (facts.id !== v.id || facts.videoHash === v.videoHash || fileHash(path.join(out, "video.mp4")) !== facts.videoHash) return v;
      return withRender(v, facts);
    }),
  };
}

/** A rendered video as a draft release asset: "3.3-import-boq.<video hash>.tar". */
const ASSET = /^(\d{1,2}\.\d{1,2})-[a-z0-9-]+\.([0-9a-f]{16})\.tar$/;

interface Asset {
  id: number;
  name: string;
  videoHash: string;
}

/** The newest asset of each video in the draft "help-videos-*" releases. */
function releaseAssets(): Map<string, Asset> {
  const repo = process.env.GITHUB_REPOSITORY || execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { encoding: "utf8" }).trim();
  const pages = JSON.parse(execFileSync("gh", ["api", "--paginate", "--slurp", `repos/${repo}/releases?per_page=100`], { encoding: "utf8", maxBuffer: 1 << 26 })) as {
    draft: boolean;
    name: string | null;
    created_at: string;
    assets: { id: number; name: string; state: string }[];
  }[][];
  const drafts = pages
    .flat()
    .filter((r) => r.draft && r.name?.startsWith("help-videos-"))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const assets = new Map<string, Asset>();
  for (const r of drafts) {
    for (const a of r.assets) {
      const m = ASSET.exec(a.name);
      if (m && a.state === "uploaded" && !assets.has(m[1]!)) assets.set(m[1]!, { id: a.id, name: a.name, videoHash: m[2]! });
    }
  }
  return assets;
}

/** Downloads and unpacks a video's asset into out/videos/<id>-<slug>/. */
function download(v: HelpVideo, asset: Asset) {
  const repo = process.env.GITHUB_REPOSITORY || execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { encoding: "utf8" }).trim();
  const tar = path.join(tmpdir(), asset.name);
  const fd = openSync(tar, "w");
  const res = spawnSync("gh", ["api", "-H", "Accept: application/octet-stream", `repos/${repo}/releases/assets/${asset.id}`], { stdio: ["ignore", fd, "inherit"] });
  closeSync(fd);
  if (res.status !== 0) throw new Error(`Could not download ${asset.name}`);
  const out = outDirOf(v);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  execFileSync("tar", ["-xf", tar, "-C", out]);
  rmSync(tar, { force: true });
  if (fileHash(path.join(out, "video.mp4")) !== asset.videoHash) throw new Error(`${asset.name} holds a video with another hash`);
  console.log(`Downloaded ${asset.name}`);
}

function select(manifest: HelpVideoManifest, args: Args, assets: Map<string, Asset> | null): HelpVideo[] {
  if (args.ids.length) {
    return args.ids.map((id) => {
      const v = manifest.videos.find((o) => o.id === id);
      if (!v) throw new Error(`No video ${id} in docs/guides/videos.json`);
      return v;
    });
  }
  return manifest.videos
    .filter((v) => {
      if (assets) {
        const a = assets.get(v.id);
        // The manifest on main may not know the render yet: the render workflow leaves it to this command.
        return !!a && (a.videoHash !== v.youtube?.videoHash || v.status !== "in-playlist");
      }
      return needsPublishing(v) && existsSync(path.join(outDirOf(v), "video.mp4"));
    })
    .slice(0, args.next ?? undefined);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const brand = loadBrand();
  let manifest = readManifest();

  const assets = args.fromRelease ? releaseAssets() : null;
  const chosen = select(manifest, args, assets);
  if (assets) {
    for (const v of chosen) {
      const asset = assets.get(v.id);
      const local = path.join(outDirOf(v), "video.mp4");
      if (asset && (!existsSync(local) || fileHash(local) !== asset.videoHash)) download(v, asset);
    }
  }
  manifest = takeRenders(manifest);
  writeManifest(manifest);
  const todo = chosen.map((c) => manifest.videos.find((v) => v.id === c.id)!).filter((v) => {
    if (needsPublishing(v)) return true;
    console.log(v.youtube ? `${v.id} is on YouTube already (${watchUrl(v.youtube.id)}), nothing to do` : `${v.id} is not rendered yet, skipped`);
    return false;
  });

  const yt = new YouTube(credentials());
  const publisher = new Publisher(manifest, brand, yt);
  const before = unitsSpentToday();
  let code = 0;
  try {
    for (const v of todo) {
      const need = unitsLeft(publisher.videos.find((o) => o.id === v.id)!);
      if (before + yt.units + need > DAILY_UNITS) throw new QuotaExhausted(`about ${before + yt.units} of ${DAILY_UNITS} units spent today, ${v.id} needs about ${need}`);
      await publisher.publish(v.id);
    }
    await publisher.syncDescriptions();
  } catch (e) {
    if (!(e instanceof QuotaExhausted)) throw e;
    console.log(e.message);
    code = EXIT_QUOTA;
  } finally {
    if (yt.units) {
      mkdirSync(OUT_ROOT, { recursive: true });
      const byOperation: Record<string, number> = {};
      for (const s of yt.spent) byOperation[s.operation] = (byOperation[s.operation] ?? 0) + s.units;
      appendFileSync(UNITS_LOG, `${JSON.stringify({ day: quotaDay(), finishedAt: new Date().toISOString(), units: yt.units, byOperation })}\n`);
    }
    console.log(`Quota: about ${yt.units} units this run, ${before + yt.units} of ${DAILY_UNITS} today (Pacific time, by this machine's log ${path.relative(process.cwd(), UNITS_LOG)})`);
    console.log(`End screens to set by hand: ${writeEndScreens(readManifest(), brand)}`);
  }
  return code;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    },
  );
}
