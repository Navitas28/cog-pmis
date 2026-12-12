import { decimal } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { spreadByMonth } from "./spread";

const entries = (m: Map<string, string>) => [...m.entries()];

describe("spreading an amount over months", () => {
  it("spreads evenly by calendar day along a linear curve, to the paisa, adding up exactly", () => {
    // 31 days in January, 28 in February: 59 days.
    const m = spreadByMonth("1000", { start: "2026-01-01", finish: "2026-02-28" });
    expect(entries(m)).toEqual([
      ["2026-01", "525.42"],
      ["2026-02", "474.58"],
    ]);
  });

  it("spreads only over what is left from a day on, along the rest of the curve", () => {
    // Started 1 January, due 28 February; today is 1 February, so all of it falls in February.
    expect(entries(spreadByMonth("1000", { start: "2026-01-01", finish: "2026-02-28" }, "2026-02-01"))).toEqual([["2026-02", "1000"]]);
    // A back-loaded curve puts more of what is left at the end.
    const back = spreadByMonth("1000", { start: "2026-01-01", finish: "2026-03-31" }, "2026-01-01", "back_loaded");
    expect(decimal.cmp(back.get("2026-03")!, back.get("2026-01")!)).toBe(1);
    expect(decimal.sum([...back.values()])).toBe("1000");
  });

  it("puts everything on the day when the dates are already past", () => {
    expect(entries(spreadByMonth("99.99", { start: "2025-01-01", finish: "2025-02-01" }, "2026-03-10"))).toEqual([["2026-03", "99.99"]]);
  });

  it("keeps negative amounts and zero exact", () => {
    expect(decimal.sum([...spreadByMonth("-10", { start: "2026-01-20", finish: "2026-03-05" }).values()])).toBe("-10");
    expect(spreadByMonth("0", { start: "2026-01-01", finish: "2026-02-01" }).size).toBe(0);
  });
});
