/**
 * BOQ export to Excel (ADR 0019). Columns come from one list whose money columns carry the field's sensitivity tag
 * (packages/shared/src/sensitivity.ts), so a role without a tag gets no column for it rather than an empty one.
 * The column list is the seed of the metadata-driven export of backlog F1.
 */
import { seesField, type SensitivityTag } from "@pmis/shared";
import ExcelJS from "exceljs";
import type { BoqRow } from "./boq.service";

interface Column {
  header: string;
  /** BoqRow field; money fields are checked against the boq_item sensitivity tags. */
  field: keyof BoqRow;
  kind: "text" | "quantity" | "money";
  width: number;
}

export function boqExportColumns(label: (key: string) => string, visible: readonly SensitivityTag[]): Column[] {
  const all: Column[] = [
    { header: "Code", field: "code", kind: "text", width: 10 },
    { header: label("boq_item"), field: "name", kind: "text", width: 60 },
    { header: "Description", field: "description", kind: "text", width: 30 },
    { header: "Unit", field: "unit", kind: "text", width: 8 },
    { header: "Quantity", field: "quantity", kind: "quantity", width: 14 },
    { header: "Rate", field: "rate", kind: "money", width: 14 },
    { header: "Amount", field: "amount", kind: "money", width: 18 },
    { header: "Budget quantity", field: "budgetQuantity", kind: "quantity", width: 16 },
    { header: "Budget rate", field: "budgetRate", kind: "money", width: 14 },
    { header: "Budget amount", field: "budgetAmount", kind: "money", width: 18 },
    { header: "Allocated", field: "allocatedQuantity", kind: "quantity", width: 14 },
    { header: "Done", field: "doneQuantity", kind: "quantity", width: 14 },
    { header: "Status", field: "status", kind: "text", width: 12 },
  ];
  return all.filter((c) => seesField("boq_item", c.field, visible));
}

const asNumber = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** The BOQ as one sheet: items in tree order, names indented by depth, parents in bold with rolled-up amounts. */
export async function boqWorkbook(rows: BoqRow[], opts: { projectName: string; label: (key: string) => string; visible: readonly SensitivityTag[] }): Promise<Buffer> {
  const columns = boqExportColumns(opts.label, opts.visible);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Cognecto PMIS";
  const ws = wb.addWorksheet(opts.label("boq"), { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.field, width: c.width }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const leaf = r.isLeaf;
    const values = Object.fromEntries(
      columns.map((c) => {
        const v = r[c.field];
        // Parents carry roll-up amounts only; their own quantity and rate fields are empty.
        if (c.kind !== "text" && !leaf && c.field !== "amount" && c.field !== "budgetAmount") return [c.field, null];
        return [c.field, c.kind === "text" ? (v ?? null) : asNumber(v)];
      }),
    );
    const row = ws.addRow(values);
    if (!leaf) row.font = { bold: true };
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (c.kind === "money") cell.numFmt = "#,##0.00";
      if (c.kind === "quantity") cell.numFmt = "#,##0.####";
      if (c.field === "name") cell.alignment = { indent: Math.min(r.depth, 10) };
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
