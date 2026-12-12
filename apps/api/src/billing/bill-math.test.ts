import { decimal, measurementInput, measurementQuantity } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { billTotals, defaultClaims, retentionReleases, valueOfQuantity } from "./bill-math";

describe("decimal rounding", () => {
  it("rounds half away from zero to the given places", () => {
    expect(decimal.round("10.125", 2)).toBe("10.13");
    expect(decimal.round("-10.125", 2)).toBe("-10.13");
    expect(decimal.round("10.124999", 2)).toBe("10.12");
    expect(decimal.round("7", 2)).toBe("7");
  });

  it("takes a percentage of an amount to the paisa", () => {
    expect(decimal.percentOf("123456.78", "5")).toBe("6172.84");
    expect(decimal.percentOf("1000", "12.5")).toBe("125");
    expect(decimal.percentOf("-200.10", "5")).toBe("-10.01");
  });

  it("multiplies measurement dimensions exactly and rounds to four places", () => {
    expect(decimal.product(["2", "12.35", "3.05", "0.115"], 4)).toBe("8.6635");
    expect(decimal.product(["-1", "1.2", "2.1"], 4)).toBe("-2.52");
  });
});

describe("valueOfQuantity", () => {
  // 100 per unit, 120 from 1 March (an approved rate change).
  const rates = { baseRate: "100", rateChanges: [{ effectiveDate: "2026-03-01", rate: "120" }] };
  const measured = [
    { date: "2026-01-31", quantity: "60" },
    { date: "2026-03-31", quantity: "40" },
  ];

  it("values cumulative quantity first in, first out, each measurement at the rate in force on its date", () => {
    expect(valueOfQuantity(measured, rates, "100", "2026-04-01")).toBe("10800");
    expect(valueOfQuantity(measured, rates, "70", "2026-04-01")).toBe("7200");
    expect(valueOfQuantity(measured, rates, "0", "2026-04-01")).toBe("0");
  });

  it("values quantity beyond the measurements at the rate in force on the bill's date", () => {
    expect(valueOfQuantity(measured, rates, "110", "2026-04-01")).toBe("12000");
    expect(valueOfQuantity([], rates, "10", "2026-02-01")).toBe("1000");
  });

  it("takes a correction (negative measurement) off the latest measured work", () => {
    expect(valueOfQuantity([...measured, { date: "2026-04-10", quantity: "-10" }], rates, "90", "2026-04-30")).toBe("9600");
  });

  it("rounds the amount to the paisa", () => {
    expect(valueOfQuantity([{ date: "2026-01-01", quantity: "1.2345" }], { baseRate: "10.01", rateChanges: [] }, "1.2345", "2026-01-01")).toBe("12.36");
  });
});

describe("defaultClaims", () => {
  it("claims what is measured, up to the item's approved quantity, in allocation order", () => {
    expect(defaultClaims(["100", "80"], "150")).toEqual(["100", "50"]);
    expect(defaultClaims(["100", "80"], "500")).toEqual(["100", "80"]);
    expect(defaultClaims(["100", "80"], "0")).toEqual(["0", "0"]);
  });

  it("keeps what earlier bills certified before claiming more, so a cap never takes a certified line back", () => {
    // Approved 520: 260 was certified at each tower; 27.48 more is measured at the first.
    expect(defaultClaims(["287.48", "260"], "520", ["260", "260"])).toEqual(["260", "260"]);
    expect(defaultClaims(["287.48", "260"], "530", ["260", "260"])).toEqual(["270", "260"]);
  });

  it("never claims below zero when a correction left an allocation's measured quantity negative", () => {
    expect(defaultClaims(["-5", "20"], "100")).toEqual(["0", "20"]);
  });
});

describe("billTotals", () => {
  const terms = {
    certificationDays: 14,
    creditDays: 30,
    retentionPercent: "5",
    retentionRelease: [{ percent: "100", event: "completion" as const }],
    defectLiabilityMonths: 12,
    advanceAmount: "100000",
    advanceRecoveryPercent: "10",
  };

  it("takes retention and advance recovery off this bill's amount; recovery stops at what is left of the advance", () => {
    expect(billTotals({ upToDate: "1000000", previous: "600000", terms, advanceRecoveredBefore: "70000" })).toEqual({
      upToDate: "1000000",
      previous: "600000",
      thisBill: "400000",
      retention: "20000",
      advanceRecovery: "30000",
      netPayable: "350000",
    });
  });

  it("passes a customer correction (this bill below zero) through, giving retention back and recovering nothing", () => {
    expect(billTotals({ upToDate: "590000", previous: "600000", terms, advanceRecoveredBefore: "0" })).toMatchObject({ thisBill: "-10000", retention: "-500", advanceRecovery: "0", netPayable: "-9500" });
  });
});

describe("retentionReleases", () => {
  const terms = {
    certificationDays: 14,
    creditDays: 30,
    retentionPercent: "5",
    retentionRelease: [
      { percent: "50", event: "completion" as const },
      { percent: "50", event: "defect_liability_end" as const },
    ],
    defectLiabilityMonths: 12,
    advanceAmount: "0",
    advanceRecoveryPercent: "0",
  };

  it("releases each tranche at completion and at the end of the defect liability period", () => {
    expect(retentionReleases("1000.01", terms, "2027-06-30")).toEqual([
      { event: "completion", percent: "50", amount: "500.01", date: "2027-06-30" },
      { event: "defect_liability_end", percent: "50", amount: "500", date: "2028-06-30" },
    ]);
  });

  it("has no dates while the completion date is unknown", () => {
    expect(retentionReleases("100", terms, null).map((r) => r.date)).toEqual([null, null]);
  });
});

describe("measurement quantity", () => {
  it("is the sum of its rows: dimensions multiplied, deductions with negative nos, or a quantity written directly", () => {
    expect(measurementQuantity([{ nos: "2", length: "10", height: "3" }, { description: "Door opening", nos: "-1", length: "1.2", height: "2.1" }, { quantity: "4.5" }])).toBe("61.98");
  });

  it("refuses a row with both dimensions and a quantity, and a negative total without a note", () => {
    const base = { allocationId: "00000000-0000-4000-8000-000000000001", measuredOn: "2026-05-01" };
    expect(measurementInput.safeParse({ ...base, rows: [{ length: "2", quantity: "3" }] }).success).toBe(false);
    expect(measurementInput.safeParse({ ...base, rows: [{ quantity: "-3" }] }).success).toBe(false);
    expect(measurementInput.safeParse({ ...base, rows: [{ quantity: "-3" }], note: "Re-measured with the customer" }).success).toBe(true);
  });
});
