import { BUILDING_PACK, resolveLabel, type ScheduleDocument } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { msProjectDocument } from "./classify.fixtures";
import { planProjectImport } from "./plan";

const label = (key: string, form: "one" | "many" = "one") => resolveLabel(key, { vertical: BUILDING_PACK.key }, form);
const plan = (doc: ScheduleDocument, today = "2026-01-01") =>
  planProjectImport({ doc, projectKey: null, pack: BUILDING_PACK, overrides: { levels: {}, branches: [] }, rootName: "Flora", dates: {}, label, today });

/** A document whose calendar works Monday to Saturday, with the holidays given. */
function withHolidays(holidays: { from: string; to: string; name: string }[]): ScheduleDocument {
  const doc = msProjectDocument([
    ["1", "Slabs"],
    ["1.1", "Ground floor"],
  ]);
  const hours = [{ from: "08:00", to: "17:00" }];
  doc.projects[0]!.calendars = [
    {
      id: "1",
      name: "Standard",
      hoursPerDay: 8,
      week: (["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const).map((day) => ({ day, hours })),
      exceptions: holidays.map((h) => ({ ...h, working: false })),
    },
  ];
  return doc;
}

describe("planProjectImport", () => {
  it("says what the file's calendar brings, for no holiday, one and several", () => {
    const message = (doc: ScheduleDocument) => plan(doc).preview.inferred.find((i) => i.key === "calendar_from_file")?.message;
    expect(message(withHolidays([]))).toBe('The working week comes from the file\'s calendar "Standard"; it has no holidays.');
    expect(message(withHolidays([{ from: "2027-01-26", to: "2027-01-26", name: "Republic Day" }]))).toBe('The working week and 1 holiday come from the file\'s calendar "Standard".');
    expect(message(withHolidays([{ from: "2027-01-26", to: "2027-01-26", name: "Republic Day" }, { from: "2027-10-20", to: "2027-10-21", name: "Diwali" }]))).toBe(
      'The working week and 3 holidays come from the file\'s calendar "Standard".',
    );
  });

  it("counts the activities placed at the lower end of a range, not the issues", () => {
    const doc = msProjectDocument([
      ["1", "Slabs"],
      ["1.1", "Ground floor to First Floor"],
      ["2", "Beams"],
      ["2.1", "Ground floor to First Floor"],
    ]);
    expect(plan(doc).preview.inferred.find((i) => i.key === "floor_ranges")).toMatchObject({ count: 2, message: "2 activities naming a range placed at its lower end." });
  });

  it("says when the file's schedule starts before today, as the forecast then runs work with no progress from today", () => {
    const doc = msProjectDocument([
      ["1", "Slabs"],
      ["1.1", "Ground floor"],
    ]);
    doc.projects[0]!.start = "2026-01-05T08:00:00";
    doc.projects[0]!.finish = "2026-01-09T17:00:00";
    const note = (today: string) => plan(doc, today).preview.inferred.find((i) => i.key === "schedule_started");
    expect(note("2026-01-05")).toBeUndefined();
    expect(note("2026-01-07")?.message).toBe(
      "The file's schedule starts on 5 Jan 2026, before today: activities with no progress updates recorded are projected from today, so the projected finish can be later than the file's 9 Jan 2026.",
    );
  });
});
