import { Injectable } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { apiKeys } from "../db/schema";

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

@Injectable()
export class ApiKeyService {
  constructor(@InjectDb() private readonly db: Db) {}

  /** Creates a key and returns the plain value once. Only its hash is stored. */
  async create(tenantId: string, name: string): Promise<{ id: string; key: string }> {
    const prefix = randomBytes(4).toString("hex");
    const key = `pmis_${prefix}_${randomBytes(24).toString("base64url")}`;
    const [row] = await this.db.insert(apiKeys).values({ tenantId, name, prefix, keyHash: hash(key) }).returning({ id: apiKeys.id });
    return { id: row!.id, key };
  }

  async verify(key: string): Promise<RequestContext | null> {
    const row = await this.db.query.apiKeys.findFirst({ where: and(eq(apiKeys.keyHash, hash(key)), isNull(apiKeys.revokedAt)) });
    if (!row) return null;
    return { tenantId: row.tenantId, identityId: null, membershipId: null, role: "adapter", source: "adapter" };
  }
}
