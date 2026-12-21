import { describe, expect, it } from "vitest";
import { alignByTexts, type SheetText } from "./align";
import { levelNumbers, proposeLevels } from "./sheet-levels";

const room = (s: string, x: number, y: number): SheetText => ({ s, x, y });
const block = [room("LIVING", 0, 0), room("DINING", 3000, 0), room("KITCHEN", 0, 4000), room("LIFT 1", 5000, 4000), room("UTILITY", 7000, 1000), room("TOILET", 2000, 6000)];
const moved = (dx: number, dy: number, texts = block) => texts.map((t) => room(t.s, t.x + dx, t.y + dy));

describe("lining sheets up by their texts", () => {
  it("finds how far the other sheet draws the same building", () => {
    const got = alignByTexts(block, moved(-597068, 39112), 0.001)!;
    expect(got.shift).toEqual([-597068, 39112]);
    expect(got.matches).toBe(6);
    expect(got.clear).toBe(true);
  });

  it("takes the shift that explains every building, not the one that fits an identical neighbour", () => {
    const two = [...block, ...moved(26000, 0)];
    const got = alignByTexts(two, moved(-1000, 500, two), 0.001)!;
    expect(got.shift).toEqual([-1000, 500]);
    expect(got.matches).toBe(12);
  });

  it("says nothing when too few texts agree", () => {
    expect(alignByTexts(block, [room("LIVING", 10, 10)], 0.001)).toBeNull();
  });
});

describe("levels proposed from a sheet name", () => {
  const levels = ["Basement", "Ground floor", ...Array.from({ length: 10 }, (_, i) => `Floor ${i + 1}`), "Terrace"].map((name) => ({ id: name, name }));

  it("reads the listed floors and drops the date", () => {
    expect(levelNumbers("20060921-typical floor plan2,4,5,8,9 & 10.dwg")).toEqual([2, 4, 5, 8, 9, 10]);
    expect(proposeLevels("20060921-typical floor plan2,4,5,8,9 & 10", levels)).toEqual(["Floor 2", "Floor 4", "Floor 5", "Floor 8", "Floor 9", "Floor 10"]);
  });

  it("reads named levels, ordinals and ranges", () => {
    expect(proposeLevels("20060509-BASEMENT-FLOOR-PLAN", levels)).toEqual(["Basement"]);
    expect(proposeLevels("20060921-GROUND FLOOR PLAN", levels)).toEqual(["Ground floor"]);
    expect(proposeLevels("20060921-FIRSTFLOORPLAN", levels)).toEqual(["Floor 1"]);
    expect(proposeLevels("mantri flora terrace 14.06.07dwg", levels)).toEqual(["Terrace"]);
    expect(levelNumbers("floors 3 to 5")).toEqual([3, 4, 5]);
  });
});
