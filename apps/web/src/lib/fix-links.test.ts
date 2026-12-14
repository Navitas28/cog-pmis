import { describe, expect, it } from "vitest";
import { fixLinkRule, keepWithAncestors, validateFixSearch } from "./fix-links";

describe("validateFixSearch", () => {
  it("keeps the search of a fix link that points at the page", () => {
    expect(validateFixSearch("/boq")({ missing: "rate" })).toEqual({ missing: "rate" });
    expect(validateFixSearch("/boq")({ missing: "quantity" })).toEqual({ missing: "quantity" });
    expect(validateFixSearch("/boq")({ missing: "unit" })).toEqual({ missing: "unit" });
    expect(validateFixSearch("/schedule")({ linked: "pending" })).toEqual({ linked: "pending" });
    expect(validateFixSearch("/locations")({ allocations: "none" })).toEqual({ allocations: "none" });
    expect(validateFixSearch("/settings")({ section: "customer" })).toEqual({ section: "customer" });
  });

  it("drops what no fix link of the page asks for: unknown values, other pages' filters and stray params", () => {
    expect(validateFixSearch("/boq")({ missing: "colour" })).toEqual({});
    expect(validateFixSearch("/boq")({ linked: "pending" })).toEqual({});
    expect(validateFixSearch("/boq")({ missing: 3 })).toEqual({});
    expect(validateFixSearch("/boq")({ missing: "rate", page: "2" })).toEqual({ missing: "rate" });
    expect(validateFixSearch("/schedule")({})).toEqual({});
  });
});

describe("fixLinkRule", () => {
  it("names the gap rule whose fix link the search came from", () => {
    expect(fixLinkRule("/boq", { missing: "rate" })).toBe("boq_item_no_rate");
    expect(fixLinkRule("/boq", { missing: "unit" })).toBe("boq_item_no_unit");
    expect(fixLinkRule("/schedule", { linked: "pending" })).toBe("activity_pending_link");
    expect(fixLinkRule("/locations", { allocations: "none" })).toBe("location_no_allocations");
    expect(fixLinkRule("/settings", { section: "customer" })).toBe("contract_no_customer");
  });

  it("is null without a filter, and for fix links that only open the page", () => {
    expect(fixLinkRule("/boq", {})).toBeNull();
    expect(fixLinkRule("/schedule", {})).toBeNull();
    expect(fixLinkRule("/boq", { missing: "colour" })).toBeNull();
  });
});

describe("keepWithAncestors", () => {
  const rows = [
    { id: "site", parentId: null },
    { id: "tower", parentId: "site" },
    { id: "f1", parentId: "tower" },
    { id: "f2", parentId: "tower" },
    { id: "yard", parentId: "site" },
    { id: "other", parentId: null },
  ];

  it("keeps the matching rows and every row above them, nothing else", () => {
    expect([...keepWithAncestors(rows, (r) => r.id === "f2")].sort()).toEqual(["f2", "site", "tower"]);
    expect([...keepWithAncestors(rows, (r) => r.id === "f1" || r.id === "yard")].sort()).toEqual(["f1", "site", "tower", "yard"]);
    expect(keepWithAncestors(rows, () => false).size).toBe(0);
  });

  it("works whatever order the rows come in", () => {
    expect([...keepWithAncestors([...rows].reverse(), (r) => r.id === "f1")].sort()).toEqual(["f1", "site", "tower"]);
  });
});
