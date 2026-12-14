import type { SpaceTimeline } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { frameAt } from "./frame-at";

const frame = (date: string) => ({ date, nodes: [], lanes: [] });
const timeline: SpaceTimeline = {
  today: "2026-12-14",
  hasPlan: true,
  frames: ["2026-10-31", "2026-11-30", "2026-12-14", "2026-12-31", "2027-01-31"].map(frame),
  ai: [],
};

describe("frameAt", () => {
  it("gives the frame on the date", () => {
    expect(frameAt(timeline, "2026-11-30")?.date).toBe("2026-11-30");
  });

  it("gives the last frame before a date between frames", () => {
    expect(frameAt(timeline, "2026-12-20")?.date).toBe("2026-12-14");
    expect(frameAt(timeline, "2026-12-01")?.date).toBe("2026-11-30");
  });

  it("gives the first frame for a date before the timeline and the last after it", () => {
    expect(frameAt(timeline, "2020-01-01")?.date).toBe("2026-10-31");
    expect(frameAt(timeline, "2030-01-01")?.date).toBe("2027-01-31");
  });

  it("gives the today frame when no date is asked for", () => {
    expect(frameAt(timeline, undefined)?.date).toBe("2026-12-14");
  });

  it("gives null without frames", () => {
    expect(frameAt({ ...timeline, frames: [] }, "2026-12-14")).toBeNull();
  });
});
