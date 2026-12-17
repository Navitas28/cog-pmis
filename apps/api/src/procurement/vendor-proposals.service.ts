import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { decimal, taxOn, type VendorProposalInput, type VendorProposalStatus } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { ApprovalRegistry } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { type Conn, day, docApproval, docCode, findRow, iso, nextNumber, text } from "./common";

export const VENDOR_PROPOSAL_RECORD = "vendor_proposal";

export interface VendorProposalView {
  id: string;
  number: number;
  code: string;
  partyId: string;
  vendorName: string;
  requestId: string | null;
  requestCode: string | null;
  title: string;
  amount: string;
  gstPercent: string;
  total: string;
  receivedOn: string;
  validUntil: string | null;
  reference: string | null;
  note: string | null;
  status: VendorProposalStatus;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

/** The party must be one of the company's vendors or subcontractors. */
export async function checkVendor(db: Conn, tenantId: string, partyId: string) {
  const res = await db.execute(sql`select roles from parties where id = ${partyId} and tenant_id = ${tenantId}`);
  const row = res.rows[0] as { roles: string[] } | undefined;
  if (!row) throw new BadRequestException("Choose a vendor from the company's parties");
  if (!row.roles.includes("vendor") && !row.roles.includes("subcontractor")) throw new BadRequestException("This party is not a vendor or subcontractor. Give it that role in the parties settings");
}

/**
 * A vendor's offer as received by staff (domain model 14, ADR 0032). One record per offer: there is no bidding,
 * comparison or award. It goes through the approval engine and can be named on an order.
 */
@Injectable()
export class VendorProposalsService implements OnModuleInit {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly registry: ApprovalRegistry,
  ) {}

  onModuleInit() {
    this.registry.register(
      docApproval(
        {
          recordType: VENDOR_PROPOSAL_RECORD,
          labelKey: "vendor_proposal",
          module: "vendor_proposals",
          table: "vendor_proposals",
          kind: "Vendor proposal",
          approvedStatus: "approved",
          rejectedStatus: "rejected",
          describe: async (_ctx, _tx, row) => ({
            title: `${docCode("VP", Number(row.number))} ${String(row.title)}`,
            amount: taxOn(decimal.norm(String(row.amount)), decimal.norm(String(row.gst_percent))).total,
          }),
        },
        this.audit,
      ),
    );
  }

  async list(ctx: RequestContext, projectId: string): Promise<VendorProposalView[]> {
    await this.access.get(ctx, projectId);
    return this.views(ctx.tenantId, projectId);
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<VendorProposalView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_proposals", "Vendor proposal", ctx.tenantId, projectId, id);
    return (await this.views(ctx.tenantId, projectId, id))[0]!;
  }

  async create(ctx: RequestContext, projectId: string, input: VendorProposalInput): Promise<VendorProposalView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      await checkVendor(tx, ctx.tenantId, input.partyId);
      if (input.purchaseRequestId) await findRow(tx, "purchase_requests", "Purchase request", ctx.tenantId, projectId, input.purchaseRequestId);
      const number = await nextNumber(tx, "vendor_proposals", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into vendor_proposals (tenant_id, project_id, number, party_id, request_id, title, amount, gst_percent, received_on, valid_until, reference, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${number}, ${input.partyId}, ${input.purchaseRequestId ?? null}, ${input.title}, ${input.amount}, ${input.gstPercent}, ${input.receivedOn},
                ${input.validUntil ?? null}, ${input.reference || null}, ${input.note || null}, ${ctx.identityId}) returning id`);
      const pid = String((res.rows[0] as { id: string }).id);
      await this.audit.record(ctx, { action: "create", entityType: VENDOR_PROPOSAL_RECORD, entityId: pid, after: { number, title: input.title } }, tx);
      return pid;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: VendorProposalInput): Promise<VendorProposalView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_proposals", "Vendor proposal", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft proposal can be changed");
      await checkVendor(tx, ctx.tenantId, input.partyId);
      if (input.purchaseRequestId) await findRow(tx, "purchase_requests", "Purchase request", ctx.tenantId, projectId, input.purchaseRequestId);
      await tx.execute(sql`
        update vendor_proposals set party_id = ${input.partyId}, request_id = ${input.purchaseRequestId ?? null}, title = ${input.title}, amount = ${input.amount}, gst_percent = ${input.gstPercent},
          received_on = ${input.receivedOn}, valid_until = ${input.validUntil ?? null}, reference = ${input.reference || null}, note = ${input.note || null}
        where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "update", entityType: VENDOR_PROPOSAL_RECORD, entityId: id, after: { title: input.title } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_proposals", "Vendor proposal", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft proposal can be deleted");
      await tx.execute(sql`delete from vendor_proposals where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: VENDOR_PROPOSAL_RECORD, entityId: id }, tx);
    });
  }

  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_proposals", "Vendor proposal", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: VENDOR_PROPOSAL_RECORD, projectId, recordId: id, note });
  }

  private async views(tenantId: string, projectId: string, onlyId?: string): Promise<VendorProposalView[]> {
    const res = await this.db.execute(sql`
      select p.*, v.name as vendor_name, r.number as request_number, i.name as creator_name
      from vendor_proposals p join parties v on v.id = p.party_id and v.tenant_id = p.tenant_id
      left join purchase_requests r on r.id = p.request_id and r.tenant_id = p.tenant_id left join identities i on i.id = p.created_by
      where p.tenant_id = ${tenantId} and p.project_id = ${projectId} ${onlyId ? sql`and p.id = ${onlyId}` : sql``} order by p.number desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const amount = decimal.norm(String(r.amount));
      const gstPercent = decimal.norm(String(r.gst_percent));
      return {
        id: String(r.id),
        number: Number(r.number),
        code: docCode("VP", Number(r.number)),
        partyId: String(r.party_id),
        vendorName: String(r.vendor_name),
        requestId: text(r.request_id),
        requestCode: r.request_number ? docCode("PR", Number(r.request_number)) : null,
        title: String(r.title),
        amount,
        gstPercent,
        total: taxOn(amount, gstPercent).total,
        receivedOn: day(r.received_on)!,
        validUntil: day(r.valid_until),
        reference: text(r.reference),
        note: text(r.note),
        status: r.status as VendorProposalStatus,
        createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
        createdAt: iso(r.created_at)!,
      };
    });
  }
}
