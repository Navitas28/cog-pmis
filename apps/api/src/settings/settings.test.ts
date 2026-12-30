import { DEFAULT_SETTINGS, keyFromLabel, resolveSettings, type SettingsOverrides, settingsOverrides, varianceReasonLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";

describe("settings resolution", () => {
  it("uses the built-in defaults when nothing is set", () => {
    const s = resolveSettings();
    expect(s.aiVarianceThresholdPts).toBe(10);
    expect(s.aiConfidenceThreshold).toBe(0.75);
    expect(s.period).toEqual({ kind: "month", closeDay: "last" });
    expect(s.periodBehindThresholdPct).toBe(10);
    expect([s.statusDelayedPts, s.statusCriticalPts]).toEqual([5, 15]);
    expect(s.scheduleDateOrder).toBe("day_first");
  });

  it("a project override wins over the tenant, and the tenant over the default", () => {
    const tenant = { aiVarianceThresholdPts: 8, scheduleDateOrder: "month_first" as const };
    expect(resolveSettings(tenant, { aiVarianceThresholdPts: 20 })).toMatchObject({ aiVarianceThresholdPts: 20, scheduleDateOrder: "month_first", aiConfidenceThreshold: 0.75 });
    expect(resolveSettings(tenant, {}).aiVarianceThresholdPts).toBe(8);
  });

  it("replaces a structured setting whole, never field by field", () => {
    const s = resolveSettings({ period: { kind: "week", closeDay: "fri" } }, { period: { kind: "month", closeDay: 25 } });
    expect(s.period).toEqual({ kind: "month", closeDay: 25 });
  });

  it("reads a stored notification email setting saved before newer kinds existed, the new kinds at their defaults", () => {
    const old = { notificationEmail: { mention: false, task_assigned: true, task_reminder: true } } as unknown as SettingsOverrides;
    expect(resolveSettings(old).notificationEmail).toEqual({
      mention: false,
      task_assigned: true,
      task_reminder: true,
      gst_lookup_done: true,
      statutory_document_submitted: false,
      statutory_document_reviewed: false,
      statutory_approved: false,
    });
    expect(settingsOverrides.safeParse(old).success).toBe(true);
  });

  it("rejects a result where the critical threshold is not above the delayed one", () => {
    expect(() => resolveSettings({ statusCriticalPts: 4 })).toThrow(/critical threshold must be more than the delayed/);
    expect(() => resolveSettings({ statusDelayedPts: 6 }, { statusCriticalPts: 6 })).toThrow();
  });

  it("rejects unknown settings and bad values in overrides", () => {
    expect(settingsOverrides.safeParse({ colour: "red" }).success).toBe(false);
    expect(settingsOverrides.safeParse({ aiConfidenceThreshold: 0.755 }).success).toBe(false);
    expect(settingsOverrides.safeParse({ period: { kind: "month", closeDay: 30 } }).success).toBe(false);
    expect(settingsOverrides.safeParse({ period: { kind: "week", closeDay: 25 } }).success).toBe(false);
    expect(settingsOverrides.safeParse({ period: { kind: "month", closeDay: "last_fri" } }).success).toBe(true);
    expect(settingsOverrides.safeParse({ varianceReasons: [{ key: "rain", label: "Rain", active: false }] }).success).toBe(false);
  });
});

describe("variance reasons", () => {
  it("labels retired and unknown keys", () => {
    const s = { varianceReasons: [{ key: "rain", label: "Monsoon rain", active: false }] };
    expect(varianceReasonLabel(s, "rain")).toBe("Monsoon rain");
    expect(varianceReasonLabel(DEFAULT_SETTINGS, "customer_hold")).toBe("Customer");
    expect(varianceReasonLabel(s, "power_cut")).toBe("Power cut");
  });

  it("makes a key from the label that does not clash", () => {
    expect(keyFromLabel("Monsoon rain!", [])).toBe("monsoon_rain");
    expect(keyFromLabel("Design", ["design"])).toBe("design_2");
    expect(keyFromLabel("2nd shift", [])).toBe("r_2nd_shift");
  });

  it("defaults to a six-day week with the national holidays, and a project can pick another tenant calendar", () => {
    const s = resolveSettings();
    expect(s.scheduleCalendar).toBe("six_day_week");
    const six = s.calendars.find((c) => c.key === "six_day_week")!;
    expect(six.workdays).toEqual(["mon", "tue", "wed", "thu", "fri", "sat"]);
    expect(six.holidays.map((h) => [h.date.slice(5), h.everyYear])).toEqual([
      ["01-26", true],
      ["08-15", true],
      ["10-02", true],
    ]);
    const seven = { key: "seven_day_week", name: "Seven-day week", workdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const, holidays: [] };
    const tenant = { calendars: [six, { ...seven, workdays: [...seven.workdays] }] };
    expect(resolveSettings(tenant, { scheduleCalendar: "seven_day_week" }).scheduleCalendar).toBe("seven_day_week");
  });

  it("rejects a calendar choice that is not in the calendar list, and calendars without working days", () => {
    expect(() => resolveSettings({}, { scheduleCalendar: "night_shift" })).toThrow(/calendar/i);
    const bad = { ...DEFAULT_SETTINGS.calendars[0]!, workdays: [] };
    expect(() => resolveSettings({ calendars: [bad] })).toThrow(/working day/);
    const badDate = { ...DEFAULT_SETTINGS.calendars[0]!, holidays: [{ date: "2027-02-30", name: "Nope", everyYear: false }] };
    expect(() => resolveSettings({ calendars: [badDate] })).toThrow(/date/i);
  });
});
