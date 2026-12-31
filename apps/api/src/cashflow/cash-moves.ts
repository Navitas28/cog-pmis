import { type SQL, sql } from "drizzle-orm";

/**
 * Money in and out of projects by basis and date, shared by the cash flow report and the home cost widget so they
 * count the same. Recorded cash movements (ADR 0013), plus as invoiced outflow the approved vendor invoices less
 * credit notes, with tax, and the approved and paid expenses. Columns: project_id, direction, basis, amount, txn_date.
 */
export const cashMoves = (tenantId: string, projectIds: SQL): SQL => sql`
  select project_id, direction, basis, amount, txn_date from cash_transactions
  where tenant_id = ${tenantId} and project_id in (${projectIds})
  union all
  select project_id, 'out', 'invoiced', case when kind = 'credit_note' then -(amount + gst) else amount + gst end, invoice_date
  from vendor_invoices where tenant_id = ${tenantId} and project_id in (${projectIds}) and status = 'approved'
  union all
  select project_id, 'out', 'invoiced', amount, expense_date
  from expenses where tenant_id = ${tenantId} and project_id in (${projectIds}) and status in ('approved', 'paid')
`;
