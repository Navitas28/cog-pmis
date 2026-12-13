import type { ProjectImportPreview } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { issueGroups, locationTree, outlineTree, withBranchRole, withLevelRole, wizardStage } from "./outline";

type Node = ProjectImportPreview["outline"][number];
const node = (outlineNumber: string, name: string, role: Node["role"], parent: string | null = null): Node => ({
  key: `k${outlineNumber}`,
  parentKey: parent ? `k${parent}` : null,
  activityId: outlineNumber,
  outlineNumber,
  level: outlineNumber.split(".").length,
  name,
  role,
  roleSource: "proposed",
});

describe("outlineTree", () => {
  it("nests the outline under its parents in file order", () => {
    const tree = outlineTree([
      node("1", "Excavation", "boq_group"),
      node("1.1", "General", "boq_item", "1"),
      node("1.1.1", "Tower A", "location", "1.1"),
      node("2", "Concrete", "boq_group"),
    ]);
    expect(tree.map((n) => n.name)).toEqual(["Excavation", "Concrete"]);
    expect(tree[0]!.children.map((n) => n.name)).toEqual(["General"]);
    expect(tree[0]!.children[0]!.children.map((n) => n.name)).toEqual(["Tower A"]);
    expect(tree[1]!.children).toEqual([]);
  });
});

describe("withLevelRole", () => {
  const none = { levels: {}, branches: [] };

  it("sets a level's role, keeping the other choices", () => {
    const branches = [{ under: "1.2", role: "activity_only" as const }];
    expect(withLevelRole({ levels: { "2": "boq_item" }, branches }, 5, "activity_only", "sub_item")).toEqual({ levels: { "2": "boq_item", "5": "activity_only" }, branches });
  });

  it("drops the choice when the level goes back to the suggested role", () => {
    expect(withLevelRole({ levels: { "5": "activity_only", "2": "boq_item" }, branches: [] }, 5, "sub_item", "sub_item")).toEqual({ levels: { "2": "boq_item" }, branches: [] });
    expect(withLevelRole(none, 3, "boq_item", "boq_item")).toEqual(none);
  });
});

describe("withBranchRole", () => {
  it("adds a branch choice for the node itself or for a level below it", () => {
    const own = withBranchRole({ levels: {}, branches: [] }, { under: "1.2.17" }, "activity_only");
    expect(own.branches).toEqual([{ under: "1.2.17", role: "activity_only" }]);
    const below = withBranchRole(own, { under: "1.2.3", level: 4 }, "sub_item");
    expect(below.branches).toEqual([
      { under: "1.2.17", role: "activity_only" },
      { under: "1.2.3", level: 4, role: "sub_item" },
    ]);
  });

  it("replaces the choice for the same branch and level, and leaves the others", () => {
    const roles = {
      levels: { "5": "activity_only" as const },
      branches: [
        { under: "1.2.3", level: 4, role: "sub_item" as const },
        { under: "1.2.3", role: "boq_item" as const },
      ],
    };
    expect(withBranchRole(roles, { under: "1.2.3", level: 4 }, "activity_only")).toEqual({
      levels: { "5": "activity_only" },
      branches: [
        { under: "1.2.3", role: "boq_item" },
        { under: "1.2.3", level: 4, role: "activity_only" },
      ],
    });
  });

  it("removes the choice when it is cleared", () => {
    const roles = { levels: {}, branches: [{ under: "1.2.3", level: 4, role: "sub_item" as const }, { under: "1.1", role: "boq_group" as const }] };
    expect(withBranchRole(roles, { under: "1.2.3", level: 4 }, null).branches).toEqual([{ under: "1.1", role: "boq_group" }]);
  });
});

describe("issueGroups", () => {
  type Issue = ProjectImportPreview["issues"][number];
  const issue = (kind: Issue["kind"], message: string, ids: string[], severity: Issue["severity"] = "note"): Issue => ({ kind, severity, message, activityIds: ids });

  it("groups issues by kind, groups with warnings first, in a fixed order of kinds", () => {
    const groups = issueGroups([
      issue("range", "A to B", ["1"]),
      issue("duplicate_name", "2 named Slabs", ["2", "3"], "warning"),
      issue("possible_typo", "Tird floor", ["4"], "warning"),
      issue("merged_names", "Terrace, Terrace floor", ["5"]),
      issue("range", "B to C", ["6"]),
    ]);
    expect(groups.map((g) => [g.kind, g.severity, g.issues.length])).toEqual([
      ["possible_typo", "warning", 1],
      ["duplicate_name", "warning", 1],
      ["merged_names", "note", 1],
      ["range", "note", 2],
    ]);
  });

  it("shows a message given twice once, with the activities of both", () => {
    const [group] = issueGroups([issue("several_locations", "Above Terrace", ["7"]), issue("several_locations", "Above Terrace", ["8"])]);
    expect(group!.issues).toEqual([issue("several_locations", "Above Terrace", ["7", "8"])]);
  });
});

describe("wizardStage", () => {
  const preview = {} as ProjectImportPreview;
  const v = (over: Partial<Parameters<typeof wizardStage>[0]>) => ({ status: "uploaded" as const, converted: false, needsProject: false, preview: null, ...over });

  it("follows the conversion, then asks for the project of a file of several", () => {
    expect(wizardStage(v({}))).toBe("converting");
    expect(wizardStage(v({ converted: true, needsProject: true }))).toBe("pick");
    expect(wizardStage(v({ status: "failed", converted: true, needsProject: true }))).toBe("pick");
  });

  it("tells a file that could not be read from a commit that failed", () => {
    expect(wizardStage(v({ status: "failed" }))).toBe("convert_failed");
    expect(wizardStage(v({ status: "failed", converted: true, preview }))).toBe("commit_failed");
  });

  it("reviews a preview, then follows the commit to its end", () => {
    expect(wizardStage(v({ status: "previewed", converted: true, preview }))).toBe("review");
    expect(wizardStage(v({ status: "committing", converted: true, preview }))).toBe("committing");
    expect(wizardStage(v({ status: "committed", converted: true, preview }))).toBe("committed");
    expect(wizardStage(v({ status: "reverted", converted: true, preview }))).toBe("reverted");
  });
});

describe("locationTree", () => {
  it("nests locations under their parent codes, parents first as the preview lists them", () => {
    const loc = (code: string, parentCode: string | null) => ({ code, name: code, nodeType: "floor", parentCode, added: false });
    const tree = locationTree([loc("S1", null), loc("B1", "S1"), loc("TA", "B1"), loc("FB", "B1")]);
    expect(tree).toHaveLength(1);
    expect(tree[0]!.children[0]!.children.map((n) => n.code)).toEqual(["TA", "FB"]);
  });
});
