import { describe, expect, it } from "vitest";
import { rateOn } from "./item-terms";

describe("rate in force on a date", () => {
  const item = {
    baseRate: "1000",
    // Approved in this order: 1,100 from 1 March, then a correction to 1,050 from the same day, then 1,200 from 1 June.
    rateChanges: [
      { effectiveDate: "2026-03-01", rate: "1100" },
      { effectiveDate: "2026-03-01", rate: "1050" },
      { effectiveDate: "2026-06-01", rate: "1200" },
    ],
  };

  it("is the original rate before the first approved rate change takes effect", () => {
    expect(rateOn(item, "2026-02-28")).toBe("1000");
  });

  it("is the latest approved rate change in effect on that day; a later approval for the same day wins", () => {
    expect(rateOn(item, "2026-03-01")).toBe("1050");
    expect(rateOn(item, "2026-05-31")).toBe("1050");
    expect(rateOn(item, "2026-06-01")).toBe("1200");
  });

  it("follows effective dates, not approval order", () => {
    // Approved second, but back-dated to January.
    expect(rateOn({ baseRate: "1000", rateChanges: [{ effectiveDate: "2026-06-01", rate: "1200" }, { effectiveDate: "2026-01-01", rate: "900" }] }, "2026-03-01")).toBe("900");
  });

  it("is null for an item that has no rate yet", () => {
    expect(rateOn({ baseRate: null, rateChanges: [] }, "2026-03-01")).toBeNull();
  });
});
