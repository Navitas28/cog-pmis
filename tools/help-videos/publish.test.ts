import type { HelpVideo } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { loadBrand } from "./brand";
import { endScreensChecklist } from "./end-screens";
import { needsPublishing, parseArgs, quotaDay, unitsLeft } from "./publish";
import { rangeEnd } from "./youtube-api";
import { description, NO_LINKS } from "./youtube";

const brand = loadBrand();

const video = (over: Partial<HelpVideo> = {}): HelpVideo => ({
  id: "3.3",
  slug: "import-boq",
  title: "Import your BOQ from Excel",
  thumbTitle: "Import your BOQ from Excel",
  playlist: 3,
  promise: "bring in your BOQ",
  roles: ["Project manager"],
  watchFirst: { id: "3.2", title: "Build the location tree" },
  next: { id: "3.4", title: "Categories" },
  guideStep: "05",
  script: "e2e/videos/3.3-import-boq.video.ts",
  permission: { module: "boq", action: "create" },
  routes: ["/projects/$projectId/boq"],
  tags: ["BOQ"],
  topicHashtag: "BOQ",
  goodToKnow: [],
  thumbCrop: { x: 0, y: 0, width: 10, height: 10 },
  contentHash: "c1",
  videoHash: "v1",
  durationSeconds: 60,
  chapters: [
    { title: "Introduction", start: 0 },
    { title: "Open the BOQ", start: 12 },
    { title: "Import", start: 30 },
  ],
  youtube: null,
  status: "rendered",
  ...over,
});
const onYoutube = (id: string, videoHash = "v1") => ({ id, videoHash, playlistId: "PL3", playlistItemId: "PI1", metadataHash: "m", replaced: [] });

describe("videos:publish arguments", () => {
  it("takes video numbers, or --next with a count, never both", () => {
    expect(parseArgs(["3.3", "3.4"])).toEqual({ ids: ["3.3", "3.4"], next: null, fromRelease: false });
    expect(parseArgs(["--next", "4", "--from-release"])).toEqual({ ids: [], next: 4, fromRelease: true });
    expect(() => parseArgs([])).toThrow(/Name the videos/);
    expect(() => parseArgs(["3.3", "--next", "2"])).toThrow(/not both/);
    expect(() => parseArgs(["--next", "0"])).toThrow(/number of videos/);
    expect(() => parseArgs(["--public"])).toThrow(/Unknown argument/);
  });
});

describe("what is left to publish", () => {
  it("is a render not on YouTube, a new render, or a step not done", () => {
    expect(needsPublishing(video())).toBe(true);
    expect(needsPublishing(video({ status: "planned", videoHash: null }))).toBe(false);
    expect(needsPublishing(video({ status: "in-playlist", youtube: onYoutube("abcdefghijk") }))).toBe(false);
    expect(needsPublishing(video({ status: "captions", youtube: onYoutube("abcdefghijk") }))).toBe(true);
    // A new render of a published video goes up again as a new video.
    expect(needsPublishing(video({ status: "rendered", videoHash: "v2", youtube: onYoutube("abcdefghijk") }))).toBe(true);
  });

  it("costs about 2,150 units for a whole video, so 4 fit in the 10,000 of a day", () => {
    const whole = unitsLeft(video());
    expect(whole).toBeGreaterThan(2_000);
    expect(whole).toBeLessThan(2_300);
    expect(4 * whole).toBeLessThan(10_000);
    // After the upload the expensive part is done.
    expect(unitsLeft(video({ status: "thumbnail", youtube: onYoutube("abcdefghijk") }))).toBeLessThan(250);
  });

  it("counts days as YouTube's quota does, from midnight Pacific time", () => {
    // 07:59 UTC is still the day before in California (PST, UTC-8).
    expect(quotaDay(new Date("2026-12-16T07:59:00Z"))).toBe("2026-12-15");
    expect(quotaDay(new Date("2026-12-16T08:00:00Z"))).toBe("2026-12-16");
  });

  it("resumes an upload after the last byte YouTube has", () => {
    expect(rangeEnd("bytes=0-8388607")).toBe(8_388_608);
    expect(rangeEnd(null)).toBe(0);
  });
});

describe("description links", () => {
  it("names the next video, with its link once it is on YouTube, and the playlist link", () => {
    const without = description(video(), brand, [{ title: "Introduction", startMs: 0 }], NO_LINKS);
    expect(without).toContain("Next: 3.4 Categories\n");
    expect(without).toContain("This playlist: 3 Set up a building project");
    const links = { video: (id: string) => (id === "3.4" ? "https://youtu.be/NEXTVIDEO01" : null), playlist: "https://www.youtube.com/playlist?list=PL3", previous: { id: "3.2", title: "Build the location tree" } };
    const withLinks = description(video(), brand, [{ title: "Introduction", startMs: 0 }], links);
    expect(withLinks).toContain("Next: 3.4 Categories https://youtu.be/NEXTVIDEO01");
    expect(withLinks).toContain("Previous: 3.2 Build the location tree");
    expect(withLinks).toContain("Playlist: https://www.youtube.com/playlist?list=PL3");
    expect(withLinks).toContain("Contact the Cognecto team at info@cognecto.com");
    expect(withLinks).toContain("00:00 Introduction");
  });
});

describe("end screen checklist", () => {
  it("lists each uploaded video with its Studio link, the next video for the left slot, the playlist and Subscribe", () => {
    const md = endScreensChecklist(
      {
        videos: [
          video({ status: "in-playlist", youtube: onYoutube("AAAAAAAAAAA") }),
          video({ id: "3.4", slug: "categories", title: "Categories", next: null, status: "in-playlist", youtube: onYoutube("BBBBBBBBBBB") }),
        ],
      },
      brand,
    );
    expect(md).toContain("- [ ] Studio: https://studio.youtube.com/video/AAAAAAAAAAA/edit");
    expect(md).toContain('Video element, "Choose specific video": 3.4 Categories, https://youtu.be/BBBBBBBBBBB');
    expect(md).toContain("Playlist element: 3 Set up a building project | Cognecto PMIS, https://www.youtube.com/playlist?list=PL3");
    expect(md).toContain("- [ ] Circle: Subscribe element");
    expect(md).toContain('"Import from video"');
  });
});
