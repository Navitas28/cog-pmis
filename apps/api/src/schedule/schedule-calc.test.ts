import { describe, expect, it } from "vitest";
import { type CalcActivity, type CalcDependency, calculateSchedule } from "./schedule-calc";

/** Monday to Friday, no holidays, so the hand calculation below is easy to follow. */
const fiveDay = { workdays: ["mon", "tue", "wed", "thu", "fri"], holidays: [] };

const act = (id: string, plannedStart: string, plannedFinish: string, extra: Partial<CalcActivity> = {}): CalcActivity => ({
  id,
  parentId: null,
  isSummary: false,
  plannedStart,
  plannedFinish,
  actualStart: null,
  actualFinish: null,
  percentDone: null,
  baselineFinish: plannedFinish,
  ...extra,
});
const dep = (predecessorId: string, successorId: string, kind: CalcDependency["kind"] = "fs", lagDays = 0): CalcDependency => ({ predecessorId, successorId, kind, lagDays });

/**
 * Known network, worked by hand in working days from Monday 4 January 2027 (day 0):
 *   A 5d                    0-5    B 10d FS A              5-15
 *   C 4d  SS A +2           2-6    D 3d  FF C +3           6-9
 *   E 2d  FS D              9-11   F 4d  FS B, FS E +2     15-19
 *   G 2d  SF C +4           4-6
 * Backward pass from 19: slack A 0, B 0, C 2, D 2, E 2, F 0, G 13. Critical path A, B, F.
 */
const network = {
  activities: [
    act("A", "2027-01-04", "2027-01-08"),
    act("B", "2027-01-11", "2027-01-22"),
    act("C", "2027-01-06", "2027-01-11"),
    act("D", "2027-01-12", "2027-01-14"),
    act("E", "2027-01-15", "2027-01-18"),
    act("F", "2027-01-25", "2027-01-28"),
    act("G", "2027-01-08", "2027-01-11"),
  ],
  dependencies: [dep("A", "B"), dep("A", "C", "ss", 2), dep("C", "D", "ff", 3), dep("D", "E"), dep("B", "F"), dep("E", "F", "fs", 2), dep("C", "G", "sf", 4)],
  calendar: fiveDay,
};

const pick = (r: ReturnType<typeof calculateSchedule>, id: string) => r.activities.get(id)!;

describe("schedule calculation", () => {
  it("gives the expected dates, slack and critical path on a known network", () => {
    const r = calculateSchedule({ ...network, dataDate: "2027-01-01" });
    const summary = Object.fromEntries([...r.activities.values()].map((a) => [a.id, [a.projectedStart, a.projectedFinish, a.slackDays, a.critical]]));
    expect(summary).toEqual({
      A: ["2027-01-04", "2027-01-08", 0, true],
      B: ["2027-01-11", "2027-01-22", 0, true],
      C: ["2027-01-06", "2027-01-11", 2, false],
      D: ["2027-01-12", "2027-01-14", 2, false],
      E: ["2027-01-15", "2027-01-18", 2, false],
      F: ["2027-01-25", "2027-01-28", 0, true],
      G: ["2027-01-08", "2027-01-11", 13, false],
    });
    expect(r.projectedFinish).toBe("2027-01-28");
    expect(r.delayDays).toBe(0);
    expect(pick(r, "A").status).toBe("not_started");
  });

  it("starts work not yet started no earlier than the data date, and moves every successor", () => {
    // Wednesday 6 January and A has not started: everything slips two working days.
    const r = calculateSchedule({ ...network, dataDate: "2027-01-06" });
    expect([pick(r, "A").projectedStart, pick(r, "A").projectedFinish]).toEqual(["2027-01-06", "2027-01-12"]);
    expect([pick(r, "B").projectedStart, pick(r, "B").projectedFinish]).toEqual(["2027-01-13", "2027-01-26"]);
    expect(pick(r, "F").projectedFinish).toBe("2027-02-01");
    expect(pick(r, "F").delayDays).toBe(4); // Thursday 28 January to Monday 1 February
    expect(r.projectedFinish).toBe("2027-02-01");
    expect(r.delayDays).toBe(4);
  });

  it("uses actual dates over plan, so a late finish moves successors and can shift the critical path", () => {
    // A finished on Tuesday 12 January instead of Friday 8. Data date Wednesday 13 January.
    const late = network.activities.map((a) => (a.id === "A" ? { ...a, actualStart: "2027-01-04", actualFinish: "2027-01-12" } : a));
    const r = calculateSchedule({ ...network, activities: late, dataDate: "2027-01-13" });
    expect(pick(r, "A")).toMatchObject({ status: "done", projectedStart: "2027-01-04", projectedFinish: "2027-01-12", slackDays: null, critical: false, delayDays: 4 });
    expect([pick(r, "B").projectedStart, pick(r, "B").projectedFinish, pick(r, "B").slackDays]).toEqual(["2027-01-13", "2027-01-26", 1]);
    // C waits for the data date now, and C-D-E-F becomes the longest path.
    expect([...r.activities.values()].filter((a) => a.critical).map((a) => a.id)).toEqual(["C", "D", "E", "F"]);
    expect(pick(r, "F").projectedFinish).toBe("2027-02-02");
    expect(pick(r, "G").slackDays).toBe(11);
  });

  it("runs the remaining work of started activities from the data date", () => {
    // Friday 8 January: A started on time but is only 20% done, so 4 of its 5 days remain.
    const behind = network.activities.map((a) => (a.id === "A" ? { ...a, actualStart: "2027-01-04", percentDone: 0.2 } : a));
    const r = calculateSchedule({ ...network, activities: behind, dataDate: "2027-01-08" });
    expect(pick(r, "A")).toMatchObject({ status: "in_progress", projectedStart: "2027-01-04", projectedFinish: "2027-01-13", delayDays: 5, critical: true });
    expect([pick(r, "B").projectedStart, pick(r, "B").projectedFinish]).toEqual(["2027-01-14", "2027-01-27"]);

    // Without a known percent, the planned duration less the days elapsed remains: one day, so A ends on plan.
    const unknown = network.activities.map((a) => (a.id === "A" ? { ...a, actualStart: "2027-01-04" } : a));
    expect(pick(calculateSchedule({ ...network, activities: unknown, dataDate: "2027-01-08" }), "A").projectedFinish).toBe("2027-01-08");
  });

  it("counts durations and lags in working days of the calendar", () => {
    const sixDay = { workdays: ["mon", "tue", "wed", "thu", "fri", "sat"], holidays: [{ date: "2026-01-26", everyYear: true }] };
    const r = calculateSchedule({
      activities: [act("X", "2027-01-25", "2027-01-27"), act("Y", "2027-01-25", "2027-01-25"), act("Z", "2027-01-30", "2027-02-01")],
      dependencies: [dep("X", "Y", "fs", 2), dep("Y", "Z")],
      calendar: sixDay,
      dataDate: "2027-01-01",
    });
    // X: Monday 25 and Wednesday 27 (Tuesday 26 is Republic Day). Y waits two working days (28, 29), then Saturday 30.
    expect([pick(r, "X").projectedStart, pick(r, "X").projectedFinish]).toEqual(["2027-01-25", "2027-01-27"]);
    expect([pick(r, "Y").projectedStart, pick(r, "Y").projectedFinish]).toEqual(["2027-01-30", "2027-01-30"]);
    // Z keeps its two working days: Monday 1 and Tuesday 2 February, over the Sunday.
    expect([pick(r, "Z").projectedStart, pick(r, "Z").projectedFinish]).toEqual(["2027-02-01", "2027-02-02"]);
  });

  it("rolls summaries up from their activities and passes summary links to them", () => {
    const r = calculateSchedule({
      activities: [
        act("S", "2027-01-04", "2027-01-15", { isSummary: true }),
        act("S1", "2027-01-04", "2027-01-08", { parentId: "S" }),
        act("S2", "2027-01-11", "2027-01-15", { parentId: "S" }),
        act("T", "2027-01-11", "2027-01-12"),
      ],
      dependencies: [dep("S1", "S2"), dep("S", "T"), dep("S", "S1")],
      calendar: fiveDay,
      dataDate: "2027-01-01",
    });
    expect(pick(r, "T")).toMatchObject({ projectedStart: "2027-01-18", projectedFinish: "2027-01-19", delayDays: 7 });
    expect(pick(r, "S")).toMatchObject({ projectedStart: "2027-01-04", projectedFinish: "2027-01-15", critical: true, slackDays: 0, delayDays: 0, status: "not_started" });
  });

  it("ignores links on a dependency loop and reports the activities on it", () => {
    const r = calculateSchedule({
      activities: [act("P", "2027-01-04", "2027-01-05"), act("Q", "2027-01-06", "2027-01-07")],
      dependencies: [dep("P", "Q"), dep("Q", "P")],
      calendar: fiveDay,
      dataDate: "2027-01-01",
    });
    expect(r.loopActivityIds).toEqual(["P", "Q"]);
    expect(pick(r, "Q").projectedFinish).toBe("2027-01-07");
  });

  it("measures delay from the last working day of a baseline finish on a day off", () => {
    // Planned to finish on Sunday 10 January: the work really ends on Friday 8, so on plan is no delay, not a day early.
    const r = calculateSchedule({ activities: [act("A", "2027-01-04", "2027-01-10")], dependencies: [], calendar: fiveDay, dataDate: "2027-01-01" });
    expect(pick(r, "A")).toMatchObject({ projectedFinish: "2027-01-08", delayDays: 0 });
    expect(r.delayDays).toBe(0);
  });

  it("keeps started work out of start links in the backward pass, and holds its finish to finish links", () => {
    // Data date Wednesday 6 January (day 2). P started Monday, 40% of 5 days done: 3 days remain, to day 5.
    // Q starts a day after P (SS +1) but not before the data date: days 2 to 5.
    // R started Monday too, half of 4 days done (2 remain, to day 4), but must finish 2 days after Q (FF +2): day 7.
    const r = calculateSchedule({
      activities: [
        act("P", "2027-01-04", "2027-01-08", { actualStart: "2027-01-04", percentDone: 0.4 }),
        act("Q", "2027-01-05", "2027-01-07"),
        act("R", "2027-01-04", "2027-01-07", { actualStart: "2027-01-04", percentDone: 0.5 }),
      ],
      dependencies: [dep("P", "Q", "ss", 1), dep("Q", "R", "ff", 2)],
      calendar: fiveDay,
      dataDate: "2027-01-06",
    });
    expect(pick(r, "R")).toMatchObject({ projectedStart: "2027-01-04", projectedFinish: "2027-01-12", slackDays: 0, critical: true });
    expect(pick(r, "Q")).toMatchObject({ projectedStart: "2027-01-06", projectedFinish: "2027-01-08", slackDays: 0, critical: true });
    // P has started, so its start link to Q cannot hold it; only the project end does.
    expect(pick(r, "P")).toMatchObject({ projectedFinish: "2027-01-08", slackDays: 2, critical: false });
  });

  it("names the predecessor that pushed work later than its plan, not the data date or a finished predecessor on time", () => {
    // Wednesday 6 January and A has not started: A waits for the data date, B (finish to start) waits for A.
    const r = calculateSchedule({ ...network, dataDate: "2027-01-06" });
    expect(pick(r, "A").drivenBy).toBeNull();
    expect(pick(r, "B").drivenBy).toBe("A");
    expect(pick(r, "F").drivenBy).toBe("B");

    // A finished on Tuesday 12 January instead of Friday 8; data date Wednesday 13 January. B starts on the data date
    // anyway, so the data date holds it, not A. E waits for D, which waits for C: each names the one that set its dates.
    const late = network.activities.map((a) => (a.id === "A" ? { ...a, actualStart: "2027-01-04", actualFinish: "2027-01-12" } : a));
    const l = calculateSchedule({ ...network, activities: late, dataDate: "2027-01-13" });
    expect([pick(l, "A").drivenBy, pick(l, "B").drivenBy, pick(l, "C").drivenBy]).toEqual([null, null, null]);
    expect(pick(l, "D").drivenBy).toBe("C");
    expect(pick(l, "E").drivenBy).toBe("D");

    // On plan nothing is pushed.
    const onPlan = calculateSchedule({ ...network, dataDate: "2027-01-01" });
    expect([...onPlan.activities.values()].filter((a) => a.drivenBy !== null)).toEqual([]);
  });

  it("names the predecessor whose finish link holds back the finish of started work", () => {
    const r = calculateSchedule({
      activities: [
        act("P", "2027-01-04", "2027-01-08", { actualStart: "2027-01-04", percentDone: 0.4 }),
        act("Q", "2027-01-05", "2027-01-07"),
        act("R", "2027-01-04", "2027-01-07", { actualStart: "2027-01-04", percentDone: 0.5 }),
      ],
      dependencies: [dep("P", "Q", "ss", 1), dep("Q", "R", "ff", 2)],
      calendar: fiveDay,
      dataDate: "2027-01-06",
    });
    expect(pick(r, "R").drivenBy).toBe("Q");
    // Q starts on the data date, later than P allows: the data date holds it, not P.
    expect(pick(r, "Q").drivenBy).toBeNull();
  });
});
