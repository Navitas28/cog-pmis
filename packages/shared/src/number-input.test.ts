import { describe, expect, it } from "vitest";
import { receiptInput } from "./billing.js";
import { expenseInput } from "./procurement.js";

/** A number typed with commas or letters is refused with the field's message; the check after the pattern must not run. */
describe("numbers that are not numbers", () => {
  it.each(["1,5", "1,00,00", "0,500", "00,00,000", "abc", ""])("refuses %j with a message instead of throwing", (amount) => {
    const parsed = expenseInput.safeParse({ category: "Site", description: "Tea", amount, expenseDate: "2027-01-01" });
    expect(parsed.error?.issues.map((i) => i.message)).toEqual(["Enter an amount such as 150000 or 1500.50"]);
  });

  it.each([["1,00,000", "100000"], ["100,000.50", "100000.50"], [" 1,500 ", "1500"]])("reads %j as %s", (typed, amount) => {
    expect(expenseInput.parse({ category: "Site", description: "Tea", amount: typed, expenseDate: "2027-01-01" }).amount).toBe(amount);
  });

  it("does the same for money received", () => {
    expect(() => receiptInput.safeParse({ amount: "1,500", date: "2027-01-01" })).not.toThrow();
  });
});
