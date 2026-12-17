import { describe, expect, it } from "vitest";
import { retryDelayMs } from "./voice";

describe("retryDelayMs", () => {
  it("waits again on a used-up quota and on a server error", () => {
    expect(retryDelayMs(429, 1, () => 1)).toBe(4_000);
    expect(retryDelayMs(503, 1, () => 1)).toBe(4_000);
  });

  it("doubles the wait up to a minute, with jitter down to half", () => {
    expect([1, 2, 3, 4, 5, 6].map((a) => retryDelayMs(429, a, () => 1))).toEqual([4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    expect(retryDelayMs(429, 2, () => 0)).toBe(4_000);
  });

  it("never tries again on a refused request or after the last try", () => {
    expect(retryDelayMs(400, 1)).toBeNull();
    expect(retryDelayMs(403, 1)).toBeNull();
    expect(retryDelayMs(429, 8)).toBeNull();
  });
});
