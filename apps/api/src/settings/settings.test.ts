import { DEFAULT_SETTINGS, reasonKeyFor, resolveSettings, settingsOverrides, varianceReasonLabel } from "@pmis/shared";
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
    expect(reasonKeyFor("Monsoon rain!", [])).toBe("monsoon_rain");
    expect(reasonKeyFor("Design", ["design"])).toBe("design_2");
    expect(reasonKeyFor("2nd shift", [])).toBe("r_2nd_shift");
  });
});
