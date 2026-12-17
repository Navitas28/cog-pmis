import { describe, expect, it } from "vitest";
import { helpVideoManifestSchema } from "./help-videos.js";

const video = {
  id: "3.3",
  slug: "import-boq",
  title: "Import your BOQ from Excel",
  thumbTitle: "Import your BOQ from Excel",
  playlist: 3,
  promise: "bring in your BOQ",
  roles: ["Project manager"],
  watchFirst: null,
  next: { id: "3.4", title: "Categories" },
  guideStep: "05",
  script: "e2e/videos/3.3-import-boq.video.ts",
  permission: { module: "boq", action: "create" },
  routes: ["/projects/$projectId/boq"],
  tags: ["BOQ"],
  topicHashtag: "BOQ",
  goodToKnow: [],
  thumbCrop: { x: 0, y: 0, width: 10, height: 10 },
  contentHash: "abc",
  videoHash: "def",
  durationSeconds: 60,
  chapters: [
    { title: "Introduction", start: 0 },
    { title: "Open the BOQ", start: 12 },
    { title: "Import", start: 30 },
  ],
  youtube: null,
  status: "rendered",
};
const issues = (v: unknown) => {
  const r = helpVideoManifestSchema.safeParse({ videos: [v] });
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("help video manifest", () => {
  it("accepts a rendered video", () => {
    expect(issues(video)).toEqual([]);
  });

  it("follows YouTube's chapter rules: from 0, at least three, each 10 seconds or longer", () => {
    expect(issues({ ...video, chapters: [{ title: "A", start: 1 }, ...video.chapters.slice(1)] })).toContain("The first chapter starts at 0");
    expect(issues({ ...video, chapters: video.chapters.slice(0, 2) })).toContain("YouTube needs at least three chapters");
    expect(issues({ ...video, chapters: [...video.chapters.slice(0, 2), { title: "Import", start: 15 }] })).toContain('Chapter "Open the BOQ" is shorter than 10 seconds');
    expect(issues({ ...video, durationSeconds: 35 })).toContain('Chapter "Import" is shorter than 10 seconds');
  });

  it("has a YouTube id once uploaded, and a video hash once rendered", () => {
    expect(issues({ ...video, status: "captions" })).toContain("Video 3.3 is captions but has no YouTube id");
    expect(issues({ ...video, videoHash: null })).toContain("Video 3.3 is rendered but has no video hash");
    const youtube = { id: "dQw4w9WgXcQ", videoHash: "def", playlistId: "PL1", playlistItemId: null, metadataHash: null, replaced: [] };
    expect(issues({ ...video, status: "in-playlist", youtube })).toEqual([]);
    expect(issues({ ...video, status: "uploaded", youtube: { ...youtube, id: "not an id" } })).not.toEqual([]);
  });

  it("keeps a video in the playlist of its number", () => {
    expect(issues({ ...video, playlist: 4 })).toContain("Video 3.3 is not in playlist 4");
  });
});
