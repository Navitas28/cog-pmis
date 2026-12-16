/**
 * The YouTube metadata of a rendered help video (docs/video-branding.md, section 10, and docs/video-series.md,
 * section 8): title, description with the chapters from 00:00, tags and upload settings, written next to the video as
 * `youtube.json` for the publisher. Nothing here talks to YouTube.
 */
import type { HelpVideo } from "@pmis/shared";
import type { Brand } from "./brand";
import type { Chapter } from "./encode";

/** "1:05" style chapter times, as YouTube reads them from a description; from 10 minutes on, "10:05". */
export const chapterTime = (ms: number) => {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/** How the roles of the title card are said in a sentence. */
const ROLE_WORDS: Record<string, string> = {
  All: "everyone",
  Director: "directors",
  "Project manager": "project managers",
  "Site engineer": "site engineers",
  QS: "quantity surveyors",
  Planner: "planners",
};
export const rolesInWords = (roles: string[]) => {
  const words = roles.map((r) => ROLE_WORDS[r] ?? r.toLowerCase());
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]!;
};

/** The line the voice reads on the title card: the promise word for word, then who the video is for. */
export const introLine = (v: HelpVideo) => `After this video, you can ${v.promise}. It is for ${rolesInWords(v.roles)}.`;
/** The line the voice reads on the end card; it names slot A's video. */
export const outroLine = (v: HelpVideo) => (v.next ? `Next, watch video ${v.next.id}, ${v.next.title}.` : "Thank you for watching.");

export const youtubeTitle = (v: HelpVideo, brand: Brand) => `${v.title} | ${brand.product} ${v.id}`;

export function description(v: HelpVideo, brand: Brand, chapters: Chapter[]) {
  const pl = brand.playlists[String(v.playlist)]!;
  const lines = [
    `After this video you can ${v.promise}.`,
    `For ${rolesInWords(v.roles)}.${v.watchFirst ? ` Watch first: ${v.watchFirst.id} ${v.watchFirst.title}.` : ""}`,
    "",
    `${brand.contact.line}, ${brand.contact.websiteUrl}`,
    "",
    "Chapters",
    ...chapters.map((c) => `${chapterTime(c.startMs)} ${c.title}`),
  ];
  if (v.goodToKnow.length) lines.push("", "Good to know", ...v.goodToKnow.map((g) => `- ${g}`));
  lines.push("");
  if (v.next) lines.push(`Next: ${v.next.id} ${v.next.title}`);
  lines.push(`This playlist: ${v.playlist} ${pl.name}`, `All ${brand.product} videos: ${brand.channel.url}/playlists`);
  lines.push("", "The narration uses a synthetic voice.", "All company names, people, projects and figures in this video are fictional.", "", [...brand.youtube.hashtags, `#${v.topicHashtag}`].join(" "));
  return lines.join("\n");
}

export function youtubeMetadata(v: HelpVideo, brand: Brand, chapters: Chapter[]) {
  const title = youtubeTitle(v, brand);
  const desc = description(v, brand, chapters);
  const tags = [...brand.youtube.everyVideoTags, ...v.tags];
  const problems: string[] = [];
  if (title.length > 100) problems.push(`The title has ${title.length} characters; YouTube allows 100`);
  if (v.title.length > 60) problems.push("The task part of the title is over 60 characters and is cut on phones");
  if (desc.length > 5000) problems.push(`The description has ${desc.length} characters; YouTube allows 5000`);
  if (/[<>]/.test(desc) || /[<>]/.test(title)) problems.push("YouTube refuses < and > in titles and descriptions");
  if (tags.join(",").length > 500) problems.push("The tags are over 500 characters together");
  const pl = brand.playlists[String(v.playlist)]!;
  return {
    metadata: {
      title,
      description: desc,
      tags,
      categoryId: brand.youtube.categoryId,
      defaultLanguage: brand.youtube.language,
      defaultAudioLanguage: brand.youtube.language,
      madeForKids: false,
      privacyStatus: "private",
      license: "youtube",
      embeddable: true,
      notifySubscribers: false,
      containsSyntheticMedia: false,
      playlist: `${v.playlist} ${pl.name} | ${brand.product}`,
      files: { video: "video.mp4", captions: "captions.vtt", thumbnail: "thumbnail.png" },
      captions: { language: brand.youtube.language, name: "English (India)" },
      // Not in the API as far as we know: set by hand in YouTube Studio after the upload.
      studio: {
        endScreen: [
          v.next ? `Video element on the left slot: ${v.next.id} ${v.next.title}` : null,
          `Playlist element on the right slot: ${v.playlist} ${pl.name}`,
          "Subscribe element on the circle",
        ].filter(Boolean),
        pinnedComment: [
          "Questions about this video? Ask below and the Cognecto team will answer.",
          v.next ? `Next video: ${v.next.id} ${v.next.title}` : null,
          `Want an account for your company? ${brand.contact.line}.`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    },
    problems,
  };
}
