import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { and, desc, eq, isNull } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { apiKeys } from "../db/schema";

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

/** "Last used" is recorded at most once a minute, so a busy adapter does not write on every call. */
const LAST_USED_EVERY_MS = 60_000;

@Injectable()
export class ApiKeyService {
  private readonly log = new Logger(ApiKeyService.name);

  constructor(@InjectDb() private readonly db: Db) {}

  /** Creates a key and returns the plain value once. Only its hash is stored. */
  async create(tenantId: string, name: string): Promise<{ id: string; key: string }> {
    const prefix = randomBytes(4).toString("hex");
    const key = `pmis_${prefix}_${randomBytes(24).toString("base64url")}`;
    const [row] = await this.db.insert(apiKeys).values({ tenantId, name, prefix, keyHash: hash(key) }).returning({ id: apiKeys.id });
    return { id: row!.id, key };
  }

  /** Keys of a tenant, newest first. The key itself is never returned again; the prefix identifies it. */
  async list(tenantId: string) {
    return this.db
      .select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt })
      .from(apiKeys)
      .where(eq(apiKeys.tenantId, tenantId))
      .orderBy(desc(apiKeys.createdAt));
  }

  async revoke(tenantId: string, id: string) {
    const [row] = await this.db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, tenantId), isNull(apiKeys.revokedAt)))
      .returning({ id: apiKeys.id });
    if (!row) throw new NotFoundException("API key not found");
  }

  async verify(key: string): Promise<RequestContext | null> {
    const row = await this.db.query.apiKeys.findFirst({ where: and(eq(apiKeys.keyHash, hash(key)), isNull(apiKeys.revokedAt)) });
    if (!row) return null;
    const now = new Date();
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_EVERY_MS) await this.recordUse(row.tenantId, row.id, now);
    return { tenantId: row.tenantId, identityId: null, membershipId: null, role: "adapter", source: "adapter" };
  }

  /** Bookkeeping only: a failed write must not fail the adapter's call. */
  private async recordUse(tenantId: string, id: string, at: Date) {
    try {
      await this.db
        .update(apiKeys)
        .set({ lastUsedAt: at })
        .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, tenantId)));
    } catch (e) {
      this.log.warn(`Could not record use of API key ${id}: ${String(e)}`);
    }
  }
}
