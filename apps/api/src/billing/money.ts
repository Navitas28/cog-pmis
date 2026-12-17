/**
 * The money position of projects from bills and cash records (domain model 19): billed and certified to date from
 * running bills, received and paid from cash movements, receivable from certified bills not yet received.
 */
import { decimal } from "@pmis/shared";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../common/db.module";

export interface MoneyPosition {
  /** Claimed up-to-date on each contract's latest bill sent to the customer. */
  billed: string;
  /** Certified up-to-date on each contract's latest certified bill. */
  certified: string;
  received: string;
  paid: string;
  /** Net payable of certified bills minus what was received against them. */
  receivable: string;
  /** Retention deducted on certified bills, less what has been received back. */
  retentionHeld: string;
}

export async function moneyPosition(db: Db, tenantId: string, projectIds: SQL): Promise<MoneyPosition> {
  const res = await db.execute(sql`
    with bills as (
      select * from running_bills where tenant_id = ${tenantId} and project_id in (${projectIds})
    ), latest_claim as (
      select distinct on (contract_id) claimed_amount from bills where status in ('claimed', 'certified') order by contract_id, number desc
    ), latest_cert as (
      select distinct on (contract_id) certified_amount from bills where status = 'certified' order by contract_id, number desc
    )
    select
      (select coalesce(sum(claimed_amount), 0) from latest_claim)::text as billed,
      (select coalesce(sum(certified_amount), 0) from latest_cert)::text as certified,
      (select coalesce(sum(net_payable), 0) from bills where status = 'certified')::text as payable,
      ((select coalesce(sum(retention_amount), 0) from bills where status = 'certified')
        - (select coalesce(sum(c.amount), 0) from cash_transactions c join bills b on b.id = c.retention_bill_id where c.tenant_id = ${tenantId}))::text as retention,
      (select coalesce(sum(c.amount), 0) from cash_transactions c join bills b on b.id = c.bill_id where c.tenant_id = ${tenantId})::text as settled,
      (select coalesce(sum(amount), 0) from cash_transactions where tenant_id = ${tenantId} and project_id in (${projectIds}) and direction = 'in' and basis = 'received')::text as received,
      (select coalesce(sum(amount), 0) from cash_transactions where tenant_id = ${tenantId} and project_id in (${projectIds}) and direction = 'out' and basis = 'paid')::text as paid
  `);
  const r = res.rows[0] as Record<string, string>;
  const v = (k: string) => decimal.norm(r[k] ?? "0");
  return { billed: v("billed"), certified: v("certified"), received: v("received"), paid: v("paid"), receivable: decimal.sub(v("payable"), v("settled")), retentionHeld: v("retention") };
}
