import { describe, expect, it } from "vitest";
import { percentOfShare, roundPercent } from "./percent";

describe("percents on the observations screen", () => {
  it("keeps enough decimals that one-decimal display rounds once", () => {
    // 23 of 124 is 18.548%: shown as 18.5%, not 18.6% from rounding to 18.55 first.
    expect(percentOfShare(23 / 124)).toBe(18.5484);
    expect(percentOfShare(23 / 124).toFixed(1)).toBe("18.5");
    expect(roundPercent(percentOfShare(23 / 124) - 50)).toBe(-31.4516);
    expect(percentOfShare(0.9)).toBe(90);
  });
});
