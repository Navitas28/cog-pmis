import type { DiscoveryService } from "@nestjs/core";
import { GAP_ACTION_AREA, GAP_RULE_KEYS, GAP_RULES, gapConflictMessage, gapMessage, type GapRuleKey, resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import type { Db } from "../common/db.module";
import type { ProjectAccessService } from "../projects/project-access.service";
import type { GapRule } from "./gap-rule";
import { GapsService } from "./gaps.service";

const label = (key: string, form: "one" | "many") => resolveLabel(key, { vertical: "building" }, form);
const roadLabel = (key: string, form: "one" | "many") => resolveLabel(key, { project: { boq_item: { one: "Schedule item", many: "Schedule items" } } }, form);

/** The gap rule catalogue (ADR 0026) holds together, so the endpoint, the guards and the web read it the same way. */
describe("gap rule catalogue", () => {
  it("blocks only with blocking rules, and every blocking rule blocks something", () => {
    for (const k of GAP_RULE_KEYS) {
      const r = GAP_RULES[k];
      expect(r.key).toBe(k);
      expect(r.severity === "blocking", k).toBe(r.blocks.length > 0);
    }
  });

  it("shows a rule on the page of every action it blocks, so a page can tell from its own gaps that a button is blocked", () => {
    for (const k of GAP_RULE_KEYS) for (const a of GAP_RULES[k].blocks) expect(GAP_RULES[k].areas, `${k} ${a}`).toContain(GAP_ACTION_AREA[a]);
  });

  it("follows ADR 0026 on what blocks what", () => {
    const blocks = Object.fromEntries(GAP_RULE_KEYS.map((k) => [k, GAP_RULES[k].blocks]));
    expect(blocks).toEqual({
      boq_item_no_rate: ["boq_submit", "bill_create", "bill_submit", "baseline_save"],
      boq_item_no_quantity: ["boq_submit", "bill_create", "bill_submit", "progress_record"],
      boq_item_no_unit: ["boq_submit", "bill_create", "bill_submit", "progress_record"],
      contract_no_customer: ["bill_create", "bill_submit"],
      activity_pending_link: [],
      no_baseline: [],
      baseline_no_value: [],
      calendar_no_holidays: [],
      location_no_allocations: [],
    });
    expect(GAP_RULES.boq_item_no_rate.needs).toBe("contract_money");
  });

  it("writes messages with the project's words, in the singular for one record", () => {
    expect(gapMessage("boq_item_no_rate", 1, label)).toBe("1 BOQ item has no rate");
    expect(gapMessage("boq_item_no_rate", 3, label)).toBe("3 BOQ items have no rate");
    expect(gapMessage("boq_item_no_rate", 3, roadLabel)).toBe("3 schedule items have no rate");
    expect(gapMessage("location_no_allocations", 2, label)).toBe("2 locations have no allocations");
    expect(gapMessage("baseline_no_value", 1, label, "Baseline 1")).toBe("Baseline 1 has no value");
    // A record's name is its own text: braces in it are not label keys.
    expect(gapMessage("baseline_no_value", 1, label, "Plan {project}")).toBe("Plan {project} has no value");
    expect(gapConflictMessage("bill_create", [{ message: "1 BOQ item has no rate" }, { message: "1 contract has no customer" }], label)).toBe(
      "To create a running bill, first fix these: 1 BOQ item has no rate; 1 contract has no customer.",
    );
  });

  it("names a record in a message exactly when the rule is named, so its rule answers the name with its count", () => {
    for (const k of GAP_RULE_KEYS) {
      const m = GAP_RULES[k].message;
      expect(m.one.includes("{name}") || m.many.includes("{name}"), k).toBe(GAP_RULES[k].named);
    }
  });

  it("never hardcodes a domain word: messages and fix links name them through label keys", () => {
    const words = /\b(BOQ|activit|location|baseline|contract|customer|project|allocation|running bill)/i;
    for (const k of GAP_RULE_KEYS) {
      const r = GAP_RULES[k];
      for (const text of [r.message.one, r.message.many, r.fix.label]) expect(text.replace(/\{[^}]+\}/g, ""), `${k}: ${text}`).not.toMatch(words);
    }
  });
});

describe("GapsService start", () => {
  const start = (keys: GapRuleKey[], unbatched: GapRuleKey[] = []) => {
    const providers = keys.map((key) => ({
      name: key,
      instance: {
        key,
        count: async () => 0,
        ...(unbatched.includes(key) ? {} : { countByProject: async () => new Map() }),
      } satisfies GapRule<GapRuleKey>,
    }));
    const discovery = { getProviders: () => providers } as unknown as DiscoveryService;
    new GapsService({} as Db, discovery, {} as ProjectAccessService).onModuleInit();
  };

  it("starts with exactly one rule per catalogue key", () => {
    expect(() => start([...GAP_RULE_KEYS])).not.toThrow();
  });
  it("refuses to start with a rule missing, doubled or unknown", () => {
    expect(() => start(GAP_RULE_KEYS.filter((k) => k !== "no_baseline"))).toThrow("No gap rule for no_baseline");
    expect(() => start([...GAP_RULE_KEYS, "no_baseline"])).toThrow("Two gap rules for no_baseline");
    expect(() => start([...GAP_RULE_KEYS, "made_up" as GapRuleKey])).toThrow("unknown rule key made_up");
  });
  it("refuses to start with a blocking rule that cannot count many projects at once, which the portfolio needs", () => {
    expect(() => start([...GAP_RULE_KEYS], ["no_baseline"])).not.toThrow();
    expect(() => start([...GAP_RULE_KEYS], ["boq_item_no_rate"])).toThrow("Blocking gap rule boq_item_no_rate has no countByProject");
  });
});
