import type { BoqSchedulePreview } from "@pmis/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/lib/types";
import { makeMe, renderAt } from "@/test/render";
import { BuildFromBoqButton, BuildFromBoqOffer, TentativeNote } from "./BuildFromBoq";

afterEach(() => vi.unstubAllGlobals());

const preview = (blocked: BoqSchedulePreview["blocked"]): BoqSchedulePreview => ({ blocked, revision: "r", start: null, finish: null, rows: [], problems: [], warnings: [] });
const who = (permissions: Me["access"]["permissions"]): Me => {
  const me = makeMe({ role: "project_manager" });
  return { ...me, access: { ...me.access, permissions } };
};
const planner = who({ schedule: ["view", "create"], boq: ["view"] });
const show = (me: Me, blocked: BoqSchedulePreview["blocked"], tentative = false) =>
  renderAt({
    ui: () => (
      <div id="page">
        <BuildFromBoqButton projectId="p1" />
        <BuildFromBoqOffer projectId="p1" onClose={() => {}} />
        <TentativeNote projectId="p1" />
      </div>
    ),
    path: "/projects/$projectId/schedule",
    url: "/projects/p1/schedule",
    me,
    data: [
      [["schedule-from-boq", "p1"], preview(blocked)],
      [["schedule-origin", "p1"], { tentative }],
    ],
  });

describe("building the schedule from the BOQ", () => {
  it("is offered while there is no schedule", async () => {
    const html = await show(planner, null);
    expect(html).toContain("Build from ");
    expect(html).toContain("has no");
    expect(html).not.toContain("disabled=");
  });

  it("says to add items first while the BOQ is empty, and offers nothing after an import", async () => {
    const html = await show(planner, "no_items");
    expect(html).toContain("disabled=");
    expect(html).toContain("BOQ items first");
    expect(html).not.toContain("has no");
  });

  it("is not shown to roles that cannot create schedules, or do not see the BOQ", async () => {
    for (const me of [who({ schedule: ["view"], boq: ["view"] }), who({ schedule: ["view", "create"] })]) {
      const html = await show(me, null);
      expect(html).toContain('id="page"');
      expect(html).not.toContain("Build");
    }
  });

  it("says when the schedule's dates are tentative", async () => {
    const html = await show(planner, "has_activities", true);
    expect(html).toContain("These dates are tentative");
    expect(html).not.toContain("Edit dates");
    expect(await show(who({ schedule: ["view", "edit"] }), "has_activities", true)).toContain("Edit dates");
    expect(await show(planner, "has_activities", false)).not.toContain("tentative");
  });
});
