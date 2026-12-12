import { DEFAULT_HOME_LAYOUT, DEFAULT_SETTINGS, homeLayoutSchema, homeWidgets, resolveSettings, SENSITIVITY_TAGS, WIDGETS } from "@pmis/shared";
import { describe, expect, it } from "vitest";

const ALL = SENSITIVITY_TAGS;

describe("home widgets (ADR 0023)", () => {
  it("shows the whole catalogue in catalogue order by default", () => {
    expect(homeWidgets(DEFAULT_HOME_LAYOUT, "portfolio", ALL)).toEqual(WIDGETS.portfolio.map((w) => w.key));
    expect(homeWidgets(DEFAULT_SETTINGS.homeLayout, "project", ALL)).toEqual(WIDGETS.project.map((w) => w.key));
  });

  it("follows the layout's order and leaves hidden widgets out", () => {
    const layout = {
      ...DEFAULT_HOME_LAYOUT,
      portfolio: { order: ["approvals", "summary"], hidden: ["map"] },
    };
    const shown = homeWidgets(layout, "portfolio", ALL);
    expect(shown.slice(0, 2)).toEqual(["approvals", "summary"]);
    expect(shown).not.toContain("map");
    // Widgets the order leaves out follow in catalogue order, so a new widget appears without a layout change.
    expect(shown.slice(2)).toEqual(WIDGETS.portfolio.map((w) => w.key).filter((k) => !["approvals", "summary", "map"].includes(k)));
  });

  it("leaves out money widgets for a role without their tag", () => {
    const noMoney = homeWidgets(DEFAULT_HOME_LAYOUT, "portfolio", []);
    expect(noMoney).not.toContain("cash_flow");
    expect(noMoney).not.toContain("money");
    expect(noMoney).not.toContain("cost_risk");
    expect(noMoney).toContain("approvals");
    const noCost = homeWidgets(DEFAULT_HOME_LAYOUT, "portfolio", ["contract_money"]);
    expect(noCost).toContain("money");
    expect(noCost).not.toContain("cost_risk");
    expect(homeWidgets(DEFAULT_HOME_LAYOUT, "project", [])).not.toContain("cash_flow");
  });

  it("rejects unknown and repeated widgets", () => {
    const bad = (portfolio: unknown) => homeLayoutSchema.safeParse({ ...DEFAULT_HOME_LAYOUT, portfolio }).success;
    expect(bad({ order: ["summary"], hidden: [] })).toBe(true);
    expect(bad({ order: ["milestones"], hidden: [] })).toBe(false);
    expect(bad({ order: ["summary", "summary"], hidden: [] })).toBe(false);
    expect(bad({ order: [], hidden: ["map", "map"] })).toBe(false);
    expect(() =>
      resolveSettings({
        homeLayout: {
          ...DEFAULT_HOME_LAYOUT,
          project: { order: ["nope"], hidden: [] },
        } as never,
      }),
    ).toThrow();
  });
});
