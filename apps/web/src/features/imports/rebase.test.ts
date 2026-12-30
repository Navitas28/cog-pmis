import type { ImportComparison, ImportMissingRecord } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { choose, chooseMissing, countChosen, missingOutcome, NO_CHOICES, rebaseInput } from "./rebase";

const rec = (id: string, parentId: string | null = null, inUse: string | null = null): ImportMissingRecord => ({ id, parentId, businessKey: id, values: {}, inUse });
const missing = [rec("1"), rec("1.1", "1"), rec("1.2", "1"), rec("2")];
const comparison = (m = missing): ImportComparison => ({ asks: true, revision: "r", existing: 9, inUse: { count: 0, reasons: [] }, missing: m });
const outcome = (c: typeof NO_CHOICES, m = missing) => Object.fromEntries([...missingOutcome(c, m)].map(([id, o]) => [id, o.choice]));

describe("choices of a rebase", () => {
  it("has no choice for missing records until the person makes it", () => {
    expect(outcome(NO_CHOICES)).toEqual({ "1": null, "1.1": null, "1.2": null, "2": null });
    expect(outcome({ ...NO_CHOICES, missing: "remove" })).toEqual({ "1": "remove", "1.1": "remove", "1.2": "remove", "2": "remove" });
  });

  it("chooses for a summary with everything under it, and keeps a summary with what stays under it", () => {
    const group = chooseMissing(NO_CHOICES, missing, "1", "remove");
    expect(outcome(group)).toEqual({ "1": "remove", "1.1": "remove", "1.2": "remove", "2": null });
    const one = chooseMissing(group, missing, "1.2", "keep");
    expect(outcome(one)).toEqual({ "1": "keep", "1.1": "remove", "1.2": "keep", "2": null });
    expect(missingOutcome(one, missing).get("1")!.held).toBe(true);
  });

  it("keeps what is in use whatever is chosen", () => {
    const used = [rec("1"), rec("1.1", "1", "Activity 1.1 has comments."), rec("2")];
    const c = { ...NO_CHOICES, missing: "remove" as const };
    expect(outcome(c, used)).toEqual({ "1": "keep", "1.1": "keep", "2": "remove" });
    expect(rebaseInput(c, comparison(used)).missing).toEqual({ default: "keep", except: ["2"] });
  });

  it("sends the shorter list, and rows that differ from the choice for all", () => {
    const c = chooseMissing({ ...NO_CHOICES, missing: "remove" }, missing, "2", "keep");
    expect(rebaseInput(c, comparison()).missing).toEqual({ default: "remove", except: ["2"] });
    const changed = choose(choose(NO_CHOICES.changed, 4, "saved"), 5, "saved");
    expect(changed.except).toEqual([4, 5]);
    expect(countChosen(changed, "file", 6)).toBe(4);
    expect(choose(changed, 4, "file").except).toEqual([5]);
  });
});
