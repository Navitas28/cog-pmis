import { DEFAULT_SETTINGS, type SettingKey, type Settings } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { LabelScope } from "@/lib/labels";
import { makeMe, renderAt } from "@/test/render";
import { draftOnToggle, rebase, SettingsForm, type Snapshot, toDraft } from "./SettingsForm";

const other = DEFAULT_SETTINGS.expenseCategories.at(-1)!;
const nothingSet: Snapshot = { inherited: DEFAULT_SETTINGS, overrides: {} };

/** The form after adding a row named `label` to a list, above "Other" where the list keeps it last, as the editor does. */
function withAddedRow(key: "varianceReasons" | "certificationReasons" | "expenseCategories", label: string) {
  const draft = toDraft(DEFAULT_SETTINGS);
  const row = { id: "new", label, active: true, ...(key === "certificationReasons" ? { needsComment: false } : {}) };
  const list = draft[key];
  const at = key === "expenseCategories" ? list.length - 1 : list.length;
  return { own: new Set<SettingKey>([key]), draft: { ...draft, [key]: [...list.slice(0, at), row, ...list.slice(at)] }, clashes: new Set<SettingKey>() };
}

describe("saving a newly added row", () => {
  // What the server stores: the added row with its key, and "Other" last among the expense categories.
  const saved: [Parameters<typeof withAddedRow>[0], Partial<Settings>][] = [
    ["expenseCategories", { expenseCategories: [...DEFAULT_SETTINGS.expenseCategories.slice(0, -1), { key: "water_tanker", label: "Water tanker", active: true }, other] }],
    ["varianceReasons", { varianceReasons: [...DEFAULT_SETTINGS.varianceReasons, { key: "water_tanker", label: "Water tanker", active: true }] }],
    ["certificationReasons", { certificationReasons: [...DEFAULT_SETTINGS.certificationReasons, { key: "water_tanker", label: "Water tanker", active: true, needsComment: false }] }],
  ];

  it.each(saved)("is recognised as the person's own save (%s)", (key, overrides) => {
    const next = rebase(withAddedRow(key, "Water tanker"), nothingSet, { ...nothingSet, overrides });
    expect([...next.clashes]).toEqual([]);
    // The row now has the key the server gave it.
    expect(next.draft[key].find((r) => r.label === "Water tanker")?.key).toBe("water_tanker");
  });

  it.each(saved)("still reports what someone else saved instead (%s)", (key, overrides) => {
    const next = rebase(withAddedRow(key, "Night guard"), nothingSet, { ...nothingSet, overrides });
    expect([...next.clashes]).toEqual([key]);
    expect(next.draft[key].some((r) => r.label === "Night guard")).toBe(true);
  });
});

describe("the company setting box", () => {
  const expenseCategories = [{ key: "water_tanker", label: "Water tanker", active: true }, other];
  const project: Snapshot = { inherited: DEFAULT_SETTINGS, overrides: { expenseCategories, statusDelayedPts: 3 } };

  it("shows the company's value when ticked, and the project's saved one when unticked again", () => {
    expect(draftOnToggle(project, false).expenseCategories.map((c) => c.label)).toEqual(DEFAULT_SETTINGS.expenseCategories.map((c) => c.label));
    const back = draftOnToggle(project, true);
    expect(back.expenseCategories.map((c) => c.label)).toEqual(["Water tanker", "Other"]);
    expect(back.statusDelayedPts).toBe("3");
  });

  it("starts from the company's value where the project has none saved", () => {
    expect(draftOnToggle(nothingSet, true).statusDelayedPts).toBe(String(DEFAULT_SETTINGS.statusDelayedPts));
  });
});

it("names each category row in the company's word", async () => {
  const html = await renderAt({
    ui: () => (
      <LabelScope tenant={{ category: { one: "Cost head", many: "Cost heads" } }}>
        <SettingsForm scope="tenant" inherited={DEFAULT_SETTINGS} overrides={{}} canEdit saving={false} onSave={() => undefined} />
      </LabelScope>
    ),
    path: "/settings",
    url: "/settings",
    me: makeMe(),
  });
  expect(html).toContain('aria-label="Cost head 1"');
  expect(html).not.toContain('aria-label="Category 1"');
});
