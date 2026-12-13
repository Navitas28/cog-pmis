import { describe, expect, it } from "vitest";
import { startOfDayIn, todayIn } from "./dates";

describe("site day", () => {
  // 00:30 on 14 Dec 2026 in India, when the UTC date is still 13 Dec.
  const justAfterMidnight = new Date("2026-12-13T19:00:00Z");

  it("is the date in the project's timezone, not the UTC date", () => {
    expect(todayIn("Asia/Kolkata", justAfterMidnight)).toBe("2026-12-14");
    expect(todayIn("UTC", justAfterMidnight)).toBe("2026-12-13");
    expect(todayIn("Asia/Kolkata", new Date("2026-12-13T18:29:59Z"))).toBe("2026-12-13");
  });

  it("began at midnight at the site", () => {
    expect(startOfDayIn("Asia/Kolkata", justAfterMidnight).toISOString()).toBe("2026-12-13T18:30:00.000Z");
    expect(startOfDayIn("UTC", justAfterMidnight).toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(startOfDayIn("America/New_York", new Date("2026-07-01T12:00:00Z")).toISOString()).toBe("2026-07-01T04:00:00.000Z");
    // The day clocks go forward in New York (8 Mar 2026) still began at midnight standard time.
    expect(startOfDayIn("America/New_York", new Date("2026-03-08T18:00:00Z")).toISOString()).toBe("2026-03-08T05:00:00.000Z");
  });
});
