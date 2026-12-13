import { describe, expect, it } from "vitest";
import { countsInWords } from "./words";

const L = (key: string, form?: "one" | "many" | "short") => {
  const words: Record<string, [string, string]> = { boq_group: ["BOQ group", "BOQ groups"], boq_item: ["BOQ item", "BOQ items"], sub_item: ["Sub-item", "Sub-items"] };
  return words[key]![form === "one" ? 0 : 1];
};

describe("countsInWords", () => {
  it("names each kind with its count, in the singular for one, joined with 'and'", () => {
    expect(countsInWords([["boq_group", 1], ["boq_item", 3], ["sub_item", 2]], L)).toBe("1 BOQ group, 3 BOQ items and 2 sub-items");
  });

  it("leaves out the kinds there are none of", () => {
    expect(countsInWords([["boq_group", 2], ["boq_item", 3], ["sub_item", 0]], L)).toBe("2 BOQ groups and 3 BOQ items");
    expect(countsInWords([["boq_group", 0], ["boq_item", 1], ["sub_item", 0]], L)).toBe("1 BOQ item");
  });

  it("says none of the last kind when every count is zero", () => {
    expect(countsInWords([["boq_group", 0], ["boq_item", 0]], L)).toBe("0 BOQ items");
  });
});
