import { describe, expect, it } from "vitest";
import { markerChainages, markerStep } from "./markers";

describe("markerStep", () => {
  it("marks every km while a km is wide on screen", () => {
    expect(markerStep(0.5)).toBe(1000);
  });

  it("thins to a round step so markers stay a clear gap apart as the road shrinks on screen", () => {
    // 0.05 px a metre: a km is 50 px, too close; 2 km is 100 px, still under the gap; 5 km is 250 px.
    expect(markerStep(0.05)).toBe(5000);
    expect(markerStep(0.1)).toBe(2000);
  });
});

describe("markerChainages", () => {
  it("puts markers on whole steps inside the road", () => {
    expect(markerChainages(250, 5000, 1000)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(markerChainages(0, 12_300, 5000)).toEqual([0, 5000, 10_000]);
  });
});
