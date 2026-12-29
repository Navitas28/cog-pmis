import { resolveLabel, SYSTEM_ROLES } from "@pmis/shared";
import { expect, it } from "vitest";
import { operations, type PmisContext } from "./operations";

const project = { id: "p1", code: "WFR-01", name: "Whitefield Residences" };
/** An admin whose screen endpoints give back these rows. */
const reading = (rows: unknown[]): PmisContext => ({
  caller: { access: { role: { key: "admin", name: null, system: true }, ...SYSTEM_ROLES.admin } } as never,
  reader: { read: async () => rows, canExport: () => true, allowed: () => true } as never,
  today: "2026-12-28", projects: [project], project, label: (key, form) => resolveLabel(key, { tenant: {} }, form),
});

const invoice = { code: "VI-1", kind: "invoice", note: null, vendorName: "Steel Co", vendorInvoiceNumber: "S-11", invoiceDate: "2026-12-01", dueDate: "2026-12-31", status: "approved", total: "1000000.00", paid: "0.00", outstanding: "800000.00" };
const creditNote = { ...invoice, code: "VI-2", kind: "credit_note", vendorInvoiceNumber: "CN-3", dueDate: null, total: "200000.00", outstanding: "0.00" };

it("subtracts a vendor credit note from the total of the invoices, as procurement does", async () => {
  const r = await operations.commercial_records!.run(reading([invoice, creditNote]), { record: "vendor_invoices", project: "p1" } as never);
  expect(r.rows.map((x) => [x.code, x.kind, x.amount])).toEqual([["VI-1", "invoice", 1_000_000], ["VI-2", "credit note", -200_000]]);
  expect(r.facts).toMatchObject({ amount_total: 800_000 });
});
