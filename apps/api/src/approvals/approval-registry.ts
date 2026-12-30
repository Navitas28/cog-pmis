import { Injectable, NotFoundException } from "@nestjs/common";
import type { ApprovalStepDef, ModuleKey } from "@pmis/shared";
import type { Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A request as the engine hands it to a record type's hooks. */
export interface ApprovalRequestRef {
  id: string;
  projectId: string;
  recordType: string;
  recordId: string;
  title: string;
  amount: string | null;
  submittedBy: string;
}

/**
 * A kind of record that goes through the approval engine (ADR 0011, "How to make a record approvable").
 * The owning module implements it and registers it with ApprovalRegistry when the module starts.
 * Every hook runs inside the engine's transaction: write with `tx` only, and throw an HttpException to refuse;
 * the whole submission or decision then rolls back.
 */
export interface ApprovableRecordType {
  /** Fixed key stored on requests and workflows, for example `boq`. Never changes once data exists. */
  readonly recordType: string;
  /** Label key of the record type (packages/shared labels), shown in screens. */
  readonly labelKey: string;
  /** Module whose approve and reject actions let a role decide steps of this record type (ADR 0019). */
  readonly module: ModuleKey;
  /** Workflow used by tenants that have not defined their own. */
  readonly defaultSteps: ApprovalStepDef[];
  /**
   * For records checked by a second person (maker-checker): who made each record's figures. None of them decides it, whoever
   * submits it, on top of the submitter, who never decides any request. Left out where only the submitter counts.
   */
  readonly maker?: {
    /** Identity ids of the makers per record id: whoever created it or changed its figures. A record without a known maker is left out. */
    of(db: Db | Tx, tenantId: string, recordIds: string[]): Promise<Map<string, string[]>>;
    /** What a maker is told when they try to decide. */
    refusal: string;
  };
  /**
   * Called on submission. Check the record can be submitted, mark it as under approval (so it cannot change while
   * it waits), and describe it. The amount chooses the steps with a minimum amount; null skips those steps.
   */
  prepareSubmission(ctx: RequestContext, tx: Tx, ref: { projectId: string; recordId: string }): Promise<{ title: string; amount: string | null }>;
  /** The last step approved: the record takes effect. */
  onApproved(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef): Promise<void>;
  /** A step rejected the request. The comment says why. */
  onRejected(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef, comment: string): Promise<void>;
  /** A step asked for changes: the submitter edits the record and submits it again. */
  onChangesRequested(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef, comment: string): Promise<void>;
}

/** The record types the engine knows. Modules register theirs in onModuleInit. */
@Injectable()
export class ApprovalRegistry {
  private readonly types = new Map<string, ApprovableRecordType>();

  register(type: ApprovableRecordType) {
    if (this.types.has(type.recordType)) throw new Error(`Approval record type ${type.recordType} is registered twice`);
    this.types.set(type.recordType, type);
  }

  get(recordType: string): ApprovableRecordType {
    const t = this.types.get(recordType);
    if (!t) throw new NotFoundException(`Unknown approval record type ${recordType}`);
    return t;
  }

  all(): ApprovableRecordType[] {
    return [...this.types.values()];
  }
}
