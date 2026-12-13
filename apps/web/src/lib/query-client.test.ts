import { MutationObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { createQueryClient } from "./query-client";

const conflict = {
  code: "data_gaps",
  message: "To submit the BOQ for approval, first fix these: 3 BOQ items have no rate.",
  action: "boq_submit",
  gaps: [
    {
      rule: "boq_item_no_rate",
      severity: "blocking",
      areas: ["boq"],
      blocks: ["boq_submit"],
      count: 3,
      message: "3 BOQ items have no rate",
      fix: { path: "/boq", search: { missing: "rate" }, label: "Add rates" },
    },
  ],
};

function run(qc: ReturnType<typeof createQueryClient>, mutationFn: () => Promise<unknown>) {
  return new MutationObserver(qc, { mutationFn }).mutate().catch(() => undefined);
}

describe("createQueryClient", () => {
  it("refreshes the data gaps after every change that succeeds, and only them", async () => {
    const qc = createQueryClient();
    qc.setQueryData(["gaps", "p1", "bills"], { gaps: [] });
    qc.setQueryData(["bills", "p1"], []);
    await run(qc, async () => ({ ok: true }));
    expect(qc.getQueryState(["gaps", "p1", "bills"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["bills", "p1"])?.isInvalidated).toBe(false);
  });

  it("leaves the data gaps alone when a change fails", async () => {
    const qc = createQueryClient();
    qc.setQueryData(["gaps", "p1", "boq"], { gaps: [] });
    await run(qc, async () => {
      throw new ApiError(400, "Bad", {});
    });
    expect(qc.getQueryState(["gaps", "p1", "boq"])?.isInvalidated).toBe(false);
  });

  it("hands a change refused for data gaps to the gap conflict handler", async () => {
    const onGapConflict = vi.fn();
    const qc = createQueryClient({ onGapConflict });
    await run(qc, async () => {
      throw new ApiError(409, conflict.message, conflict);
    });
    await run(qc, async () => {
      throw new ApiError(409, "Code already used", { message: "Code already used" });
    });
    expect(onGapConflict).toHaveBeenCalledTimes(1);
    expect(onGapConflict.mock.calls[0]?.[0].gaps[0].fix.path).toBe("/boq");
  });
});
