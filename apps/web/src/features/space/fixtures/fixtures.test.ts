import { nodeSummarySchema, spaceModelSchema, spaceTimelineSchema } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { buildingModel, buildingNodeSummary, buildingTimeline, roadModel, roadNodeSummary, roadTimeline } from "./index";

/** The fixtures web work builds against are real responses: they parse against the shared contracts, so they cannot drift. */
describe("space fixtures follow the contracts", () => {
  it.each([
    ["building model", buildingModel],
    ["road model", roadModel],
  ])("%s parses as a space model", (_, model) => {
    expect(spaceModelSchema.parse(model)).toEqual(model);
  });

  it.each([
    ["building timeline", buildingTimeline],
    ["road timeline", roadTimeline],
  ])("%s parses as a model timeline", (_, timeline) => {
    expect(spaceTimelineSchema.parse(timeline)).toEqual(timeline);
  });

  it.each([
    ["building floor", buildingNodeSummary],
    ["road stretch", roadNodeSummary],
  ])("%s summary parses as a node summary", (_, summary) => {
    expect(nodeSummarySchema.parse(summary)).toEqual(summary);
  });

  it("timelines and summaries name nodes of their model", () => {
    for (const [model, timeline, summary] of [
      [buildingModel, buildingTimeline, buildingNodeSummary],
      [roadModel, roadTimeline, roadNodeSummary],
    ] as const) {
      const ids = new Set(model.nodes.map((n) => n.id));
      for (const frame of timeline.frames) for (const n of frame.nodes) expect(ids).toContain(n.id);
      for (const a of timeline.ai) expect(ids).toContain(a.id);
      expect(ids).toContain(summary.node.id);
      for (const p of summary.node.path) expect(ids).toContain(p.id);
    }
  });
});
