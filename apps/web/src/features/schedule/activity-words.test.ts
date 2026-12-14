import { describe, expect, it } from "vitest";
import type { ActivityRow } from "@/lib/types";
import { delayReason, plannedLine } from "./activity-words";

const row = (over: Partial<ActivityRow>): ActivityRow => ({ status: "not_started", delayDays: 0, pushedBy: null, plannedPercent: null, plannedBasis: null, isSummary: false, ...over }) as ActivityRow;

describe("delay reason", () => {
  it("names the predecessor that pushed late work not started", () => {
    expect(delayReason(row({ delayDays: 3, pushedBy: "A1010" }))).toBe("Pushed by A1010");
  });

  it("names it for started work held by a finish link too", () => {
    expect(delayReason(row({ status: "in_progress", delayDays: 2, pushedBy: "A1010" }))).toBe("Pushed by A1010");
  });

  it("says nothing when the work is on time or early, done, or late on its own", () => {
    expect(delayReason(row({ delayDays: 0, pushedBy: "A1010" }))).toBeNull();
    expect(delayReason(row({ delayDays: -2, pushedBy: "A1010" }))).toBeNull();
    expect(delayReason(row({ status: "done", delayDays: 4, pushedBy: "A1010" }))).toBeNull();
    expect(delayReason(row({ delayDays: 3, pushedBy: null }))).toBeNull();
  });
});

describe("planned line", () => {
  it("says the planned percent is by time when no value is linked", () => {
    expect(plannedLine(row({ isSummary: true, plannedPercent: 1, plannedBasis: "time" }))).toBe("Planned 1% by time");
    expect(plannedLine(row({ plannedPercent: 40, plannedBasis: "time" }))).toBe("Not linked · Planned 40% by time");
  });

  it("gives the plain percent when it is by value, and a dash without one", () => {
    expect(plannedLine(row({ isSummary: true, plannedPercent: 12.4, plannedBasis: "value" }))).toBe("Planned 12%");
    expect(plannedLine(row({ plannedPercent: null, plannedBasis: null }))).toBe("Not linked · Planned -");
  });
});
