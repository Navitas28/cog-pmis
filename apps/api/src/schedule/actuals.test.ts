import { describe, expect, it } from "vitest";
import { actualDatesFromProgress } from "./actuals";

const e = (workDate: string, quantity: number) => ({ workDate, quantity });

describe("activity actual dates from progress", () => {
  it("has no actual dates before any work is recorded", () => {
    expect(actualDatesFromProgress([{ quantity: 10, entries: [] }])).toEqual({ actualStart: null, actualFinish: null });
  });

  it("starts on the first day of work and finishes when every linked allocation is complete", () => {
    const allocs = [
      { quantity: 10, entries: [e("2027-01-06", 4), e("2027-01-12", 6)] },
      { quantity: 5, entries: [e("2027-01-04", 2)] },
    ];
    expect(actualDatesFromProgress(allocs)).toEqual({ actualStart: "2027-01-04", actualFinish: null });
    allocs[1]!.entries.push(e("2027-01-15", 3));
    expect(actualDatesFromProgress(allocs)).toEqual({ actualStart: "2027-01-04", actualFinish: "2027-01-15" });
  });

  it("follows corrections: completion is the day work last reached the full quantity", () => {
    const entries = [e("2027-01-04", 10), e("2027-01-08", -3), e("2027-01-11", 3)];
    expect(actualDatesFromProgress([{ quantity: 10, entries }])).toEqual({ actualStart: "2027-01-04", actualFinish: "2027-01-11" });
    // Work removed again entirely: not started.
    expect(actualDatesFromProgress([{ quantity: 10, entries: [e("2027-01-04", 2), e("2027-01-05", -2)] }])).toEqual({ actualStart: null, actualFinish: null });
  });

  it("reads entries in date order, whatever order they come in", () => {
    expect(actualDatesFromProgress([{ quantity: 4, entries: [e("2027-01-09", 2), e("2027-01-02", 2)] }])).toEqual({ actualStart: "2027-01-02", actualFinish: "2027-01-09" });
  });

  it("counts work within a tenth of a percent of the quantity as complete, so rounded entries still finish", () => {
    const thirds = [e("2027-01-04", 33.333), e("2027-01-05", 33.333), e("2027-01-06", 33.333)];
    expect(actualDatesFromProgress([{ quantity: 100, entries: thirds }]).actualFinish).toBe("2027-01-06");
    expect(actualDatesFromProgress([{ quantity: 100, entries: [e("2027-01-04", 99.8)] }]).actualFinish).toBeNull();
  });
});
