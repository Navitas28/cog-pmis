import { ACTIVITY_DEFINITION, type ImportReplace } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { chosen, missingRecords, recordsToRemove, revisionOf } from "./replace";

const rec = (wbs: string, parent: string | null = null) => ({ id: `id-${wbs}`, values: { wbs, parent } });
const tree = [rec("1"), rec("1.1", "1"), rec("1.1.1", "1.1"), rec("1.2", "1"), rec("2")];
const rebase = (def: "keep" | "remove", except: string[] = []): Extract<ImportReplace, { mode: "rebase" }> => ({ mode: "rebase", revision: "r", missing: { default: def, except }, changed: { default: "file", except: [] }, added: { default: "add", except: [] } });
const removed = (r: ReturnType<typeof rebase>, inUse: [string, string][] = []) => recordsToRemove(ACTIVITY_DEFINITION, tree, r, new Map(inUse), "parent").map((x) => x.values.wbs);

describe("what an import removes", () => {
  it("follows the default and its exceptions", () => {
    expect(removed(rebase("remove"))).toEqual(["1", "1.1", "1.1.1", "1.2", "2"]);
    expect(removed(rebase("keep"))).toEqual([]);
    expect(removed(rebase("keep", ["id-2"]))).toEqual(["2"]);
    expect(chosen({ default: "file", except: [4] }, ["file", "saved"], 4)).toBe("saved");
    expect(chosen({ default: "saved", except: [4] }, ["file", "saved"], 5)).toBe("saved");
  });

  it("keeps what is in use, and the summaries above anything kept", () => {
    expect(removed(rebase("remove", ["id-1.1.1"]))).toEqual(["1.2", "2"]);
    expect(removed(rebase("remove"), [["id-1.2", "Activity 1.2 has comments."]])).toEqual(["1.1", "1.1.1", "2"]);
  });

  it("finds missing records by key, and names the set compared with", () => {
    const one = revisionOf(ACTIVITY_DEFINITION, tree);
    expect(revisionOf(ACTIVITY_DEFINITION, [...tree].reverse())).toBe(one);
    expect(revisionOf(ACTIVITY_DEFINITION, tree.slice(1))).not.toBe(one);
    expect(missingRecords(ACTIVITY_DEFINITION, tree, new Set(["1", "1.1", "1.1.1", "1.2"])).map((r) => r.values.wbs)).toEqual(["2"]);
  });
});
