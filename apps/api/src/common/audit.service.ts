import { Injectable } from "@nestjs/common";
import { auditLog } from "../db/schema";
import { InjectDb, type Db } from "./db.module";
import type { RequestContext } from "./request-context";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

@Injectable()
export class AuditService {
  constructor(@InjectDb() private readonly db: Db) {}

  /** Records an audit entry. Pass the transaction when the change is part of one, so both commit together. */
  async record(
    ctx: RequestContext,
    entry: { action: string; entityType: string; entityId?: string | null; before?: unknown; after?: unknown; source?: string },
    tx?: Tx,
  ) {
    await (tx ?? this.db).insert(auditLog).values({
      tenantId: ctx.tenantId,
      actorId: ctx.identityId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      source: entry.source ?? ctx.source,
    });
  }
}
