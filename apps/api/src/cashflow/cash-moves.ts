import { type SQL, sql } from "drizzle-orm";

/**
 * Money in and out of projects by basis and date, shared by the cash flow report and the home cost widget so they
 * count the same records. Recorded cash movements (ADR 0013), plus as invoiced outflow the approved vendor invoices
 * less credit notes, and the approved and paid expenses. Columns: project_id, direction, basis, amount, txn_date.
 *
 * Cash flow counts tax, since it is money that moves. A comparison with budgets passes `beforeTax`, since budget rates
 * are before tax: tax is left out of the invoices and of the payments made against them.
 */
export const cashMoves = (tenantId: string, projectIds: SQL, { beforeTax = false } = {}): SQL => {
  const paid = beforeTax ? sql`case when i.amount + i.gst > 0 then round(c.amount * i.amount / (i.amount + i.gst), 2) else c.amount end` : sql`c.amount`;
  const invoiced = beforeTax ? sql`amount` : sql`amount + gst`;
  return sql`
    select c.project_id, c.direction, c.basis, ${paid} as amount, c.txn_date from cash_transactions c
    left join vendor_payments v on v.id = c.vendor_payment_id and v.tenant_id = c.tenant_id
    left join vendor_invoices i on i.id = v.invoice_id and i.tenant_id = c.tenant_id
    where c.tenant_id = ${tenantId} and c.project_id in (${projectIds})
    union all
    select project_id, 'out', 'invoiced', case when kind = 'credit_note' then -(${invoiced}) else ${invoiced} end, invoice_date
    from vendor_invoices where tenant_id = ${tenantId} and project_id in (${projectIds}) and status = 'approved'
    union all
    select project_id, 'out', 'invoiced', amount, expense_date
    from expenses where tenant_id = ${tenantId} and project_id in (${projectIds}) and status in ('approved', 'paid')
  `;
};
