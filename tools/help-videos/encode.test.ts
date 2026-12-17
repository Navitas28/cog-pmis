import { describe, expect, it } from "vitest";
import { timeline } from "./encode";
import type { RecordingLog } from "./recorder";
import type { Clip } from "./voice";

const log: RecordingLog = {
  id: "2.4-company-defaults",
  title: "Company defaults",
  chapters: [
    { title: "One", startMs: 0 },
    { title: "Two", startMs: 20_000 },
    { title: "Three", startMs: 40_000 },
  ],
  frameSize: { width: 1920, height: 1080 },
  frames: [],
  durationMs: 60_000,
  posterMs: 0,
  marks: [],
};
const clip = (durationMs: number): Clip => ({ text: "Next, watch video 3.1, Create a building project.", spoken: "", file: "outro.wav", durationMs });
const intro = clip(3000);
const lowers = ["one.png", "two.png", "three.png"];

describe("timeline", () => {
  it("rings the end card's chime 4.5 s into the card after a short outro line", () => {
    const t = timeline(log, intro, clip(4000), lowers);
    expect(t.endChimeAtMs - t.endAtMs).toBe(4500);
  });

  it("moves the chime to the end of a longer take of the outro line", () => {
    const t = timeline(log, intro, clip(4085), lowers);
    const outro = t.lines.at(-1)!;
    expect(t.endChimeAtMs).toBe(outro.atMs + 4085);
  });

  it("refuses an outro line that runs well into the end card", () => {
    expect(() => timeline(log, intro, clip(7600), lowers)).toThrow(/keep it under 7.5 s/);
  });
});
