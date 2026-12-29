import { describe, expect, it } from "vitest";
import { chainageClashes, coverageOf, coveredLength, coveredRanges, coveredShareWithin } from "./chainage";

describe("chainage coverage", () => {
  it("merges overlapping and touching ranges on both sides", () => {
    expect(
      coveredLength(
        [
          { from: 0, to: 300, side: "both" },
          { from: 200, to: 500, side: "both" },
          { from: 500, to: 600, side: "both" },
          { from: 900, to: 1000, side: "both" },
        ],
        "both",
      ),
    ).toBe(700);
  });

  it("counts one side as half of a two-sided carriageway", () => {
    expect(coveredLength([{ from: 0, to: 400, side: "lhs" }], "both")).toBe(200);
    expect(coveredLength([{ from: 0, to: 400, side: "lhs" }, { from: 0, to: 400, side: "rhs" }], "both")).toBe(400);
    expect(coveredLength([{ from: 0, to: 400, side: "lhs" }, { from: 100, to: 300, side: "both" }], "both")).toBe(300);
  });

  it("counts only the allocation's own side when the allocation covers one side", () => {
    expect(coveredLength([{ from: 0, to: 400, side: "lhs" }, { from: 0, to: 1000, side: "rhs" }], "lhs")).toBe(400);
    expect(coveredLength([{ from: 0, to: 400, side: "both" }], "rhs")).toBe(400);
  });

  it("ignores empty and reversed ranges", () => {
    expect(coveredLength([{ from: 100, to: 100, side: "both" }, { from: 300, to: 200, side: "both" }], "both")).toBe(0);
  });
});

describe("covered ranges per lane", () => {
  const done = [
    { from: 0, to: 300, side: "both" as const },
    { from: 300, to: 500, side: "lhs" as const },
    { from: 800, to: 1000, side: "rhs" as const },
    { from: 900, to: 950, side: "both" as const },
  ];

  it("merges touching and overlapping ranges that cover the lane", () => {
    expect(coveredRanges(done, "lhs")).toEqual([
      { from: 0, to: 500 },
      { from: 900, to: 950 },
    ]);
    expect(coveredRanges(done, "rhs")).toEqual([
      { from: 0, to: 300 },
      { from: 800, to: 1000 },
    ]);
  });

  it("returns nothing when no range covers the lane", () => {
    expect(coveredRanges([{ from: 0, to: 100, side: "lhs" }], "rhs")).toEqual([]);
  });
});

describe("coverage from additions minus removals", () => {
  it("removes a stretch from the covered range", () => {
    const covered = coverageOf([
      { from: 2000, to: 3000, side: "both", removes: false },
      { from: 2500, to: 3000, side: "both", removes: true },
    ]);
    expect(coveredRanges(covered, "lhs")).toEqual([{ from: 2000, to: 2500 }]);
    expect(coveredRanges(covered, "rhs")).toEqual([{ from: 2000, to: 2500 }]);
    expect(coveredLength(covered, "both")).toBe(500);
  });

  it("splits a range when the middle is removed, and removes only the given side", () => {
    const covered = coverageOf([
      { from: 0, to: 1000, side: "both", removes: false },
      { from: 400, to: 600, side: "lhs", removes: true },
    ]);
    expect(coveredRanges(covered, "lhs")).toEqual([
      { from: 0, to: 400 },
      { from: 600, to: 1000 },
    ]);
    expect(coveredRanges(covered, "rhs")).toEqual([{ from: 0, to: 1000 }]);
    expect(coveredLength(covered, "both")).toBe(900);
  });

  it("applies entries in order, so a stretch removed and reported again is covered", () => {
    const covered = coverageOf([
      { from: 0, to: 1000, side: "both", removes: false },
      { from: 0, to: 1000, side: "both", removes: true },
      { from: 200, to: 300, side: "rhs", removes: false },
    ]);
    expect(coveredRanges(covered, "lhs")).toEqual([]);
    expect(coveredRanges(covered, "rhs")).toEqual([{ from: 200, to: 300 }]);
  });

  it("ignores a removal over a stretch that was never covered", () => {
    const covered = coverageOf([
      { from: 0, to: 500, side: "both", removes: true },
      { from: 100, to: 200, side: "both", removes: false },
      { from: 600, to: 900, side: "both", removes: true },
    ]);
    expect(coveredLength(covered, "both")).toBe(100);
  });
});

describe("share of a range that is covered", () => {
  const covered = coverageOf([
    { from: 0, to: 1000, side: "both", removes: false },
    { from: 1500, to: 2000, side: "lhs", removes: false },
  ]);
  it("is the covered length inside the range over its length, per side of the allocation", () => {
    expect(coveredShareWithin(covered, "both", 500, 1500)).toBe(0.5);
    expect(coveredShareWithin(covered, "both", 1500, 2000)).toBe(0.5);
    expect(coveredShareWithin(covered, "lhs", 1500, 2000)).toBe(1);
    expect(coveredShareWithin(covered, "rhs", 1500, 2000)).toBe(0);
    expect(coveredShareWithin(covered, null, 0, 1000)).toBe(1);
  });
  it("is zero for an empty range", () => {
    expect(coveredShareWithin(covered, "both", 700, 700)).toBe(0);
  });
});

describe("chainage used at more than one place", () => {
  type Range = Parameters<typeof coveredLength>[0][number];
  const on = (from: number, to: number, side: Range["side"] = "both"): Range => ({ from, to, side });
  const at = (id: string, ...ground: Range[]) => ({ id, name: id, ground });
  const work = (from: number, to: number, branch: ReturnType<typeof at>[], side: Range["side"] = "both") => ({ from, to, side, branch });
  const root = at("Contract");
  const north = at("North", on(0, 3500));
  const south = at("South", on(0, 8000));

  it("names the branches that start their chainage again, even where the work itself does not overlap", () => {
    expect(chainageClashes([work(0, 500, [north, at("N1", on(0, 500))]), work(0, 500, [south, at("S1", on(0, 500))])])).toEqual(["North", "South"]);
    expect(chainageClashes([work(1500, 2000, [root, north]), work(4000, 4500, [root, south])])).toEqual(["North", "South"]);
  });

  it("accepts neighbours, opposite sides, and work at a location and inside it", () => {
    expect(chainageClashes([work(0, 500, [north, at("N1", on(0, 500))]), work(500, 1000, [north, at("N2", on(500, 1000))])])).toEqual([]);
    expect(chainageClashes([work(0, 500, [north, at("L", on(0, 500, "lhs"))], "lhs"), work(0, 500, [north, at("R", on(0, 500, "rhs"))], "rhs")])).toEqual([]);
    expect(chainageClashes([work(0, 3500, [north]), work(0, 500, [north, at("N1", on(0, 500))])])).toEqual([]);
  });

  it("compares every range below a location, not their outer ends", () => {
    const gap = at("Gap", on(0, 500), on(2000, 2500));
    expect(chainageClashes([work(0, 500, [gap]), work(500, 1000, [at("Inside the gap", on(500, 2000))])])).toEqual([]);
    expect(chainageClashes([work(0, 500, [gap]), work(1000, 1500, [at("Over the end", on(1000, 2100))])])).toEqual(["Gap", "Over the end"]);
  });

  it("compares the work itself where the locations carry no chainage", () => {
    const [a, b] = [at("A"), at("B")];
    expect(chainageClashes([work(0, 500, [a]), work(400, 900, [b])])).toEqual(["A", "B"]);
    expect(chainageClashes([work(0, 500, [a]), work(500, 900, [b])])).toEqual([]);
    expect(chainageClashes([work(0, 500, [a]), work(500, 900, [north])])).toEqual(["A", "North"]);
  });
});
