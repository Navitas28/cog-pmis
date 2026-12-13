import { describe, expect, it } from "vitest";
import { aiVarianceText, aiVarianceTone } from "./ai-variance";

describe("aiVarianceText", () => {
  it("says where the site stands against the AI", () => {
    expect(aiVarianceText(-31.5, "Site")).toBe("Site 31.5 pts below AI");
    expect(aiVarianceText(12, "Site")).toBe("Site 12.0 pts above AI");
  });

  it("reads as a match when the difference rounds to 0.0", () => {
    expect(aiVarianceText(0, "Site")).toBe("Matches AI");
    expect(aiVarianceText(0.04, "Site")).toBe("Matches AI");
    expect(aiVarianceText(-0.04, "Site")).toBe("Matches AI");
    expect(aiVarianceText(0.06, "Site")).toBe("Site 0.1 pts above AI");
  });

  it("uses the site label it is given", () => {
    expect(aiVarianceText(-5, "Field team")).toBe("Field team 5.0 pts below AI");
  });
});

describe("aiVarianceTone", () => {
  const t = { aiVarianceThresholdPts: 10 };
  it("asks for a check at the threshold either way, not for one direction", () => {
    expect(aiVarianceTone(-10, t)).toBe("warn");
    expect(aiVarianceTone(25, t)).toBe("warn");
    expect(aiVarianceTone(5, t)).toBe("neutral");
    expect(aiVarianceTone(-4.9, t)).toBe("ok");
    expect(aiVarianceTone(0, t)).toBe("ok");
  });
});
