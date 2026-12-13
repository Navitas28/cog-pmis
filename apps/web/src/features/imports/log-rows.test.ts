import type { ImportBatchView } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { logRows } from "./log-rows";

const batch = (id: string, createdAt: string, parentImportId: string | null = null) => ({ id, createdAt, parentImportId }) as ImportBatchView;

describe("logRows", () => {
  it("keeps files imported on their own as rows, newest first as the log lists them", () => {
    const rows = logRows([batch("b2", "2026-12-02"), batch("b1", "2026-12-01")]);
    expect(rows.map((r) => (r.kind === "batch" ? r.batch.id : r.parentImportId))).toEqual(["b2", "b1"]);
  });

  it("nests the steps of a project import under one row, at the place of its newest step, the steps in the order they ran", () => {
    const rows = logRows([
      batch("excel", "2026-12-05"),
      batch("activities", "2026-12-03T10:02", "pi"),
      batch("boq", "2026-12-03T10:01", "pi"),
      batch("locations", "2026-12-03T10:00", "pi"),
      batch("older", "2026-12-01"),
    ]);
    expect(rows.map((r) => (r.kind === "batch" ? r.batch.id : r.parentImportId))).toEqual(["excel", "pi", "older"]);
    const group = rows[1]!;
    expect(group.kind === "project_import" && group.batches.map((b) => b.id)).toEqual(["locations", "boq", "activities"]);
  });
});
