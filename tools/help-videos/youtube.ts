/**
 * The YouTube metadata of a rendered help video (docs/video-branding.md, section 10, and docs/video-series.md,
 * section 8): title, description with the chapters from 00:00 and links, tags and upload settings. The render writes
 * them next to the video as `youtube.json` for review; the publisher (publish.ts) builds them again with the links
 * known at upload time. Nothing here talks to YouTube.
 */
import type { HelpVideo } from "@pmis/shared";
import type { Brand } from "./brand";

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

/** Links to other videos and the playlist, known only once they are on YouTube; a link not known yet is left out. */
export interface DescriptionLinks {
  /** The watch link of a video by its number, once it is uploaded. */
  video: (id: string) => string | null;
  /** The series playlist's link. */
  playlist: string | null;
  /** The video whose "Next" is this one. */
  previous: { id: string; title: string } | null;
}

export const NO_LINKS: DescriptionLinks = { video: () => null, playlist: null, previous: null };
export const watchUrl = (youtubeId: string) => `https://youtu.be/${youtubeId}`;
export const playlistUrl = (playlistId: string) => `https://www.youtube.com/playlist?list=${playlistId}`;
export const playlistTitle = (v: Pick<HelpVideo, "playlist">, brand: Brand) => `${v.playlist} ${brand.playlists[String(v.playlist)]!.name} | ${brand.product}`;

/** The description (docs/video-branding.md, section 10): chapters from 00:00, then links that are known. */
export function description(v: HelpVideo, brand: Brand, chapters: { title: string; startMs: number }[], links: DescriptionLinks = NO_LINKS) {
  const pl = brand.playlists[String(v.playlist)]!;
  const withLink = (o: { id: string; title: string }) => [o.id, o.title, links.video(o.id)].filter(Boolean).join(" ");
  const lines = [
    `After this video you can ${v.promise}.`,
    `For ${rolesInWords(v.roles)}.${v.watchFirst ? ` Watch first: ${withLink(v.watchFirst)}` : ""}`,
    "",
    `${brand.contact.line}, ${brand.contact.websiteUrl}`,
    "",
    "Chapters",
    ...chapters.map((c) => `${chapterTime(c.startMs)} ${c.title}`),
  ];
  if (v.goodToKnow.length) lines.push("", "Good to know", ...v.goodToKnow.map((g) => `- ${g}`));
  lines.push("");
  if (v.next) lines.push(`Next: ${withLink(v.next)}`);
  if (links.previous) lines.push(`Previous: ${withLink(links.previous)}`);
  lines.push(links.playlist ? `Playlist: ${links.playlist}` : `This playlist: ${v.playlist} ${pl.name}`, `All ${brand.product} videos: ${brand.channel.url}/playlists`);
  lines.push("", "The narration uses a synthetic voice.", "All company names, people, projects and figures in this video are fictional.", "", [...brand.youtube.hashtags, `#${v.topicHashtag}`].join(" "));
  return lines.join("\n");
}

export function youtubeMetadata(v: HelpVideo, brand: Brand, chapters: { title: string; startMs: number }[], links: DescriptionLinks = NO_LINKS) {
  const title = youtubeTitle(v, brand);
  const desc = description(v, brand, chapters, links);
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
      // Only the introduction, 0.1, tells subscribers; it is still uploaded private.
      notifySubscribers: v.id === "0.1",
      containsSyntheticMedia: false,
      playlist: playlistTitle(v, brand),
      files: { video: "video.mp4", captions: "captions.vtt", thumbnail: "thumbnail.png" },
      captions: { language: brand.youtube.language, name: "English" },
      // Not in the API: set by hand in YouTube Studio after the upload (out/videos/end-screens.md lists them).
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
