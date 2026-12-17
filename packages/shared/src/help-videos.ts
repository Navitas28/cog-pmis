import { z } from "zod";
import { ACTIONS, MODULE_KEYS } from "./access.js";

/**
 * The manifest of the customer help videos, `docs/guides/videos.json` (docs/generate-video.md, decision 7).
 * Written by hand for what a video is about, by `npm run videos:render` for what a render produced (duration,
 * chapters, hashes, status), and by `npm run videos:publish` for what is on YouTube.
 */

/**
 * Where a video is on its way to YouTube; each publishing step moves it one on, so a stopped run carries on where it
 * stopped. "in-playlist" is the last step: the video is on the channel, private, with captions and thumbnail, in its
 * playlist. Making it public is done by hand in YouTube Studio and is not recorded here.
 */
export const HELP_VIDEO_STATUSES = ["planned", "rendered", "uploaded", "captions", "thumbnail", "in-playlist"] as const;
export type HelpVideoStatus = (typeof HELP_VIDEO_STATUSES)[number];

/** What the publisher put on YouTube for a video. */
export const helpVideoYoutubeSchema = z
  .object({
    /** The YouTube video id: https://youtu.be/<id>. */
    id: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
    /** The `videoHash` of the render that was uploaded; a new render with another hash is uploaded as a new video. */
    videoHash: z.string().min(1),
    /** The series playlist the video is in, and its entry there. */
    playlistId: z.string().nullable(),
    playlistItemId: z.string().nullable(),
    /** Hash of the title, description and tags last set on YouTube: the description links to videos uploaded later. */
    metadataHash: z.string().nullable(),
    /** Earlier uploads this one replaced; they stay on the channel (public ones are made unlisted) so old links work. */
    replaced: z.array(z.string()),
  })
  .strict();

/** A video number, "playlist.video": "3.3". */
export const helpVideoIdSchema = z.string().regex(/^\d{1,2}\.\d{1,2}$/, 'A video number is "playlist.video", for example "3.3"');

const otherVideo = z.object({ id: helpVideoIdSchema, title: z.string().min(1).max(60) }).strict();

export const helpVideoChapterSchema = z
  .object({
    title: z.string().min(1).max(40),
    /** Seconds from the start of the video. */
    start: z.number().min(0),
  })
  .strict();

export const helpVideoSchema = z
  .object({
    id: helpVideoIdSchema,
    /** Folder name part after the number: `out/videos/3.3-import-boq/`. */
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    /** The task in plain words, sentence case; the YouTube title adds "| Cognecto PMIS 3.3". */
    title: z.string().min(1).max(60),
    /** Thumbnail title: 2 to 5 words, at most 26 characters. */
    thumbTitle: z.string().min(1).max(26),
    playlist: z.number().int().min(0).max(10),
    /** Ends "after this video you can ...": what the viewer can do afterwards. */
    promise: z.string().min(1).max(160),
    /** Who it is for, as shown on the title card. */
    roles: z.array(z.string().min(1)).min(1),
    watchFirst: otherVideo.nullable(),
    next: otherVideo.nullable(),
    /** The walkthrough step it comes from (docs/guides/walkthrough), so `videos:render -- 05` finds it too. */
    guideStep: z.string().regex(/^\d{2}[a-z]?$/).nullable(),
    /** The recording script, from the repository root. */
    script: z.string().regex(/^e2e\/videos\/.+\.video\.ts$/),
    /**
     * True when the video shows the 3D view: WebGL drawn in software is too slow for a smooth recording, so it is
     * rendered on a machine with a graphics chip, never by the render workflow (whose runners have none).
     */
    needsGpu: z.literal(true).optional(),
    /** The permission its task needs: the app lists the video only to people who can do the task. */
    permission: z.object({ module: z.enum(MODULE_KEYS), action: z.enum(ACTIONS) }).strict(),
    /** App routes the video shows, for the play button in the page header. */
    routes: z.array(z.string().startsWith("/")).min(1),
    /** Three to five search tags of its own; the channel adds its common ones. */
    tags: z.array(z.string().min(1)).min(1).max(5),
    /** The last of the three description hashtags, without "#". */
    topicHashtag: z.string().regex(/^[A-Za-z0-9]+$/),
    /** Current limits a viewer would otherwise hit, for the description's "Good to know". */
    goodToKnow: z.array(z.string().min(1)).max(3),
    /** The thumbnail's screen detail: a crop of the poster frame, in recording pixels. */
    thumbCrop: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().positive(), height: z.number().int().positive() }).strict(),
    /** Written by the render: the hash of what it was made from, and the hash of the video file it made. */
    contentHash: z.string().nullable(),
    videoHash: z.string().nullable(),
    durationSeconds: z.number().positive().nullable(),
    chapters: z.array(helpVideoChapterSchema),
    /** Written by the publisher. */
    youtube: helpVideoYoutubeSchema.nullable(),
    status: z.enum(HELP_VIDEO_STATUSES),
  })
  .strict();

export const helpVideoManifestSchema = z
  .object({ videos: z.array(helpVideoSchema) })
  .strict()
  .superRefine((m, ctx) => {
    const seen = new Set<string>();
    m.videos.forEach((v, i) => {
      if (seen.has(v.id)) ctx.addIssue({ code: "custom", path: ["videos", i, "id"], message: `Video ${v.id} is listed twice` });
      seen.add(v.id);
      if (Number(v.id.split(".")[0]) !== v.playlist) ctx.addIssue({ code: "custom", path: ["videos", i, "playlist"], message: `Video ${v.id} is not in playlist ${v.playlist}` });
      const onYoutube = HELP_VIDEO_STATUSES.indexOf(v.status) >= HELP_VIDEO_STATUSES.indexOf("uploaded");
      if (onYoutube && !v.youtube) ctx.addIssue({ code: "custom", path: ["videos", i, "youtube"], message: `Video ${v.id} is ${v.status} but has no YouTube id` });
      if (v.status !== "planned" && !v.videoHash) ctx.addIssue({ code: "custom", path: ["videos", i, "videoHash"], message: `Video ${v.id} is ${v.status} but has no video hash` });
      // YouTube's chapter rules: from 00:00, at least three, each 10 seconds or longer.
      if (v.chapters.length) {
        if (v.chapters[0]!.start !== 0) ctx.addIssue({ code: "custom", path: ["videos", i, "chapters"], message: "The first chapter starts at 0" });
        if (v.chapters.length < 3) ctx.addIssue({ code: "custom", path: ["videos", i, "chapters"], message: "YouTube needs at least three chapters" });
        const ends = [...v.chapters.slice(1).map((c) => c.start), v.durationSeconds ?? Infinity];
        v.chapters.forEach((c, j) => {
          if (ends[j]! - c.start < 10) ctx.addIssue({ code: "custom", path: ["videos", i, "chapters", j], message: `Chapter "${c.title}" is shorter than 10 seconds` });
        });
      }
    });
  });

export type HelpVideo = z.infer<typeof helpVideoSchema>;
export type HelpVideoChapter = z.infer<typeof helpVideoChapterSchema>;
export type HelpVideoManifest = z.infer<typeof helpVideoManifestSchema>;
export type HelpVideoYoutube = z.infer<typeof helpVideoYoutubeSchema>;
