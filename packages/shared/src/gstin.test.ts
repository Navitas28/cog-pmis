import { describe, expect, it } from "vitest";
import { gstinCheckChar, gstinState, isValidGstin, looksLikeGstin, normalizeGstin } from "./gstin.js";

describe("gstin", () => {
  it("accepts a number with the right check character and refuses a wrong one", () => {
    const first14 = "27AAPFU0939F1Z";
    const good = first14 + gstinCheckChar(first14);
    expect(good).toBe("27AAPFU0939F1ZV");
    expect(isValidGstin(good)).toBe(true);
    expect(isValidGstin(good.slice(0, 14) + "A")).toBe(false);
  });

  it("normalises spaces and case, and reads the state from the code", () => {
    expect(normalizeGstin(" 27aapfu0939f1zv ")).toBe("27AAPFU0939F1ZV");
    expect(isValidGstin(" 27aapfu0939f1zv ")).toBe(true);
    expect(gstinState("27AAPFU0939F1ZV")).toBe("Maharashtra");
    expect(gstinState("29AAACA0001A1Z5")).toBe("Karnataka");
  });

  it("tells a GSTIN from other tax ids and refuses an unknown state code", () => {
    expect(looksLikeGstin("AAPFU0939F")).toBe(false);
    expect(looksLikeGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("25AAPFU0939F1Z" + gstinCheckChar("25AAPFU0939F1Z"))).toBe(false);
  });
});
