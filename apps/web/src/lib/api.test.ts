import { describe, expect, it } from "vitest";
import { ApiError, dataGapConflictOf } from "./api";

const conflict = {
  code: "data_gaps",
  message: "To create a running bill, first fix these: 1 contract has no customer.",
  action: "bill_create",
  gaps: [
    {
      rule: "contract_no_customer",
      severity: "blocking",
      areas: ["project", "bills", "cash"],
      blocks: ["bill_create", "bill_submit"],
      count: 1,
      message: "1 contract has no customer",
      fix: { path: "/settings", search: {}, label: "Set the customer" },
    },
  ],
};

describe("dataGapConflictOf", () => {
  it("reads the gaps of an action refused for data gaps", () => {
    const got = dataGapConflictOf(new ApiError(409, conflict.message, conflict));
    expect(got?.action).toBe("bill_create");
    expect(got?.gaps.map((g) => g.message)).toEqual(["1 contract has no customer"]);
  });

  it("is null for any other error", () => {
    expect(dataGapConflictOf(new ApiError(409, "Code already used", { message: "Code already used" }))).toBeNull();
    expect(dataGapConflictOf(new ApiError(400, "Bad", conflict))).toBeNull();
    expect(dataGapConflictOf(new Error("Network"))).toBeNull();
    expect(dataGapConflictOf(undefined)).toBeNull();
  });
});
