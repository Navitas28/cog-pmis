import { describe, expect, it } from "vitest";
import { baselineWithoutValue, hasPlan, type PlanFacts } from "./plan-facts";

const plan = (baseline: PlanFacts["baseline"], hasAllocatedValue = true): PlanFacts => ({ baseline, hasAllocatedValue });

/** The facts project status and the baseline_no_value gap rule both read, so they cannot disagree. */
describe("plan facts", () => {
  it("are a plan only with an active baseline that has dated activities", () => {
    expect(hasPlan(plan(null))).toBe(false);
    expect(hasPlan(plan({ name: "Baseline 1", dated: false, valued: false }))).toBe(false);
    expect(hasPlan(plan({ name: "Baseline 1", dated: true, valued: false }))).toBe(true);
  });

  it("say nothing about the baseline's value until there is a plan and allocated value to weigh it by", () => {
    expect(baselineWithoutValue(plan(null))).toBeNull();
    expect(baselineWithoutValue(plan({ name: "Baseline 1", dated: false, valued: false }))).toBeNull();
    expect(baselineWithoutValue(plan({ name: "Baseline 1", dated: true, valued: false }, false))).toBeNull();
  });

  it("name the active baseline while it carries no planned value, and nothing once it does", () => {
    expect(baselineWithoutValue(plan({ name: "Baseline 1", dated: true, valued: false }))).toBe("Baseline 1");
    expect(baselineWithoutValue(plan({ name: "Baseline 2", dated: true, valued: true }))).toBe(false);
  });
});
