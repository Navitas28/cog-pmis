import { describe, expect, it } from "vitest";
import { buildingNodeSummary, roadNodeSummary } from "../fixtures";
import { panelRows } from "./panel-rows";

const settings = { statusDelayedPts: 5, aiVarianceThresholdPts: 10 };
const all = { boq: true, schedule: true, observations: true, hindrances: true, comments: true, allTasks: true };

describe("panelRows", () => {
  it("gives the big figures of a floor behind plan, with the variance in points and the behind tone", () => {
    const view = panelRows(buildingNodeSummary, { access: all, settings, siteLabel: "Site" });
    const { reported, planned, variance } = view.figures;
    expect(reported.text).toBe("50.1%");
    expect(planned.text).toBe("98.1%");
    expect(variance).toEqual({ text: "-48.0 pts", tone: "warn", points: -48 });
  });

  it("gives the AI figure with where the site stands against it, amber from the company's threshold", () => {
    // The road fixture: reported 94, AI 88, so the site reads 6 points above what the AI sees.
    const above = panelRows(roadNodeSummary, { access: all, settings: { ...settings, aiVarianceThresholdPts: 5 }, siteLabel: "Site" });
    expect(above.figures.ai).toEqual({ percent: 88, text: "88.0%", note: "Site 6.0 pts above AI", tone: "warn" });
    const within = panelRows(roadNodeSummary, { access: all, settings: { ...settings, aiVarianceThresholdPts: 20 }, siteLabel: "Site" });
    expect(within.figures.ai?.tone).toBe("ok");
    const none = panelRows({ ...roadNodeSummary, progress: { ...roadNodeSummary.progress, ai: null } }, { access: all, settings, siteLabel: "Site" });
    expect(none.figures.ai).toBeNull();
  });

  it("lists BOQ allocations with formatted quantities and amounts, and the node's value", () => {
    const { boq, money } = panelRows(buildingNodeSummary, { access: all, settings, siteLabel: "Site" });
    expect(boq.state).toBe("ready");
    expect(boq.showAmount).toBe(true);
    expect(boq.rows[0]).toEqual({
      id: buildingNodeSummary.allocations[0]!.id,
      code: "2.1",
      name: "RCC M25 in slabs and beams",
      unit: "cum",
      layer: null,
      location: null,
      allocated: "142",
      done: "142",
      left: "0",
      overrun: null,
      percent: 100,
      amount: "₹11.08 L",
    });
    expect(boq.rows[3]).toMatchObject({ allocated: "2,600", done: "0", left: "2,600", percent: 0 });
    expect(boq.totalAmount).toBe("₹48.55 L");
    expect(money).toEqual({ value: "₹48.55 L", achieved: "₹24.32 L", planned: "₹47.63 L", left: "₹24.23 L" });
  });

  it("hides money where the role does not see it, without hiding the quantities", () => {
    const redacted = {
      ...buildingNodeSummary,
      progress: {
        ...buildingNodeSummary.progress,
        value: null,
        achievedValue: null,
        plannedValue: null,
        ai: { ...buildingNodeSummary.progress.ai!, value: null },
      },
      allocations: buildingNodeSummary.allocations.map((a) => ({ ...a, rate: null, amount: null })),
    };
    const { boq, money } = panelRows(redacted, { access: all, settings, siteLabel: "Site" });
    expect(money).toBeNull();
    expect(boq.showAmount).toBe(false);
    expect(boq.totalAmount).toBeNull();
    expect(boq.rows[0]).toMatchObject({ allocated: "142", amount: null });
  });

  it("says a section is hidden for a role without the module, and empty when there is nothing in it", () => {
    // The API sends a section the role may not see as empty: the role's access tells hidden from empty.
    const none = { ...buildingNodeSummary, allocations: [], activities: [], observations: { open: 0, latest: [] }, hindrances: [] };
    const hidden = panelRows(none, {
      access: { boq: false, schedule: false, observations: false, hindrances: false, comments: false, allTasks: false },
      settings,
      siteLabel: "Site",
    });
    expect([hidden.boq.state, hidden.schedule.state, hidden.photon.state, hidden.tasks.actionsState]).toEqual(["hidden", "hidden", "hidden", "hidden"]);
    // Without the comments count the role sees no number; without all tasks it sees its own open tasks.
    expect([hidden.tasks.comments, hidden.tasks.mineOnly]).toEqual([null, true]);
    const empty = panelRows(none, { access: all, settings, siteLabel: "Site" });
    expect([empty.boq.state, empty.schedule.state, empty.photon.state, empty.tasks.actionsState]).toEqual(["empty", "empty", "empty", "empty"]);
  });

  it("lists activities with their dates, slack, delay against the baseline and the critical flag", () => {
    const { schedule } = panelRows(buildingNodeSummary, { access: all, settings, siteLabel: "Site" });
    expect(schedule.critical).toBe(2);
    expect(schedule.rows[1]).toEqual({
      id: buildingNodeSummary.activities[1]!.id,
      code: "4.7",
      name: "Floor 5 masonry",
      status: "not_started",
      start: "11 Nov 2026",
      finish: "20 Dec 2026",
      projectedFinish: "28 Jan 2027",
      slack: "0 days",
      delay: { text: "39 days late", tone: "warn" },
      critical: true,
    });
    // Done work shows when it actually ran, and has no slack.
    expect(schedule.rows[0]).toMatchObject({ status: "done", start: "6 Nov 2026", finish: "10 Dec 2026", slack: null, critical: false });
    const early = {
      ...buildingNodeSummary,
      activities: [
        { ...buildingNodeSummary.activities[1]!, delayDays: -1, slackDays: 1 },
        { ...buildingNodeSummary.activities[2]!, delayDays: 0 },
      ],
    };
    const rows = panelRows(early, { access: all, settings, siteLabel: "Site" }).schedule.rows;
    expect(rows.map((r) => [r.delay?.text, r.slack])).toEqual([
      ["1 day early", "1 day"],
      ["On time", "0 days"],
    ]);
  });

  it("gives Photon's open count and latest observations, and the open tasks, comments and recovery actions", () => {
    const { photon, tasks } = panelRows(buildingNodeSummary, { access: all, settings, siteLabel: "Site" });
    expect(photon.openCount).toBe(2);
    expect(photon.rows[1]).toEqual({
      id: buildingNodeSummary.observations.latest[1]!.id,
      when: "5 Dec 2026",
      work: "3.1 AAC blockwork 200 mm",
      estimate: "4%",
      confidence: "79%",
      note: "East wing hidden by scaffolding",
    });
    expect(tasks).toEqual({
      actionsState: "ready",
      openTasks: 3,
      mineOnly: false,
      comments: 5,
      actions: [
        {
          id: buildingNodeSummary.hindrances[0]!.id,
          title: "Get the tower crane back in service after the breakdown",
          work: "3.1 AAC blockwork 200 mm",
          due: "20 Dec 2026",
          overdue: false,
        },
      ],
    });
  });

  it("shows work done past the allocation as an overrun, not a negative quantity left", () => {
    const over = {
      ...buildingNodeSummary,
      allocations: [{ ...buildingNodeSummary.allocations[0]!, doneQuantity: "150.5000", leftQuantity: "-8.5000", percent: 100 }],
    };
    const row = panelRows(over, { access: all, settings, siteLabel: "Site" }).boq.rows[0]!;
    expect(row).toMatchObject({ done: "150.5", left: "0", overrun: "8.5" });
    expect(panelRows(buildingNodeSummary, { access: all, settings, siteLabel: "Site" }).boq.rows[2]).toMatchObject({ left: "96", overrun: null });
  });
});
