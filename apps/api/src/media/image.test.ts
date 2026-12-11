import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { exifTime, processImage } from "./image";

describe("exifTime", () => {
  it("uses the offset written by the camera", () => {
    expect(exifTime("2026:12:10 14:03:22", "+05:30", "Europe/London")?.toISOString()).toBe("2026-12-10T08:33:22.000Z");
    expect(exifTime("2026:12:10 14:03:22", "-04:00", "Asia/Kolkata")?.toISOString()).toBe("2026-12-10T18:03:22.000Z");
  });

  it("reads a time without offset in the project's timezone, across daylight saving changes", () => {
    expect(exifTime("2026:12:10 14:03:22", undefined, "Asia/Kolkata")?.toISOString()).toBe("2026-12-10T08:33:22.000Z");
    expect(exifTime("2026:07:01 12:00:00", null, "Europe/London")?.toISOString()).toBe("2026-07-01T11:00:00.000Z");
    expect(exifTime("2026:01:01 12:00:00", null, "Europe/London")?.toISOString()).toBe("2026-01-01T12:00:00.000Z");
  });

  it("ignores values that are not EXIF times", () => {
    expect(exifTime("yesterday", undefined, "Asia/Kolkata")).toBeNull();
    expect(exifTime(1234, undefined, "Asia/Kolkata")).toBeNull();
    expect(exifTime("0000:00:00 00:00:00", undefined, "Asia/Kolkata")?.getUTCFullYear()).not.toBe(2026);
  });
});

describe("processImage", () => {
  it("turns portrait photos upright and drops implausible times", async () => {
    const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#fff" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExif({ IFD2: { DateTimeOriginal: "1999:01:01 00:00:00" } })
      .toBuffer();
    const f = await processImage(jpeg, "Asia/Kolkata");
    expect([f.width, f.height]).toEqual([600, 800]);
    expect(f.takenAt).toBeNull();
    expect(f.lat).toBeNull();
    const t = await sharp(f.variants.thumb).metadata();
    expect([t.width, t.height, t.format]).toEqual([360, 480, "webp"]);
    expect(t.exif).toBeUndefined();
  });

  it("refuses bytes that are not an image", async () => {
    await expect(processImage(Buffer.from("nope"), "Asia/Kolkata")).rejects.toThrow();
  });
});
