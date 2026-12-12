import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { AuditService } from "../common/audit.service";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { ApiKeyService } from "./api-key.service";

/** API keys for adapters such as Photon (domain model 21). Needs the integrations module (admins by default). */
@Controller("api-keys")
export class ApiKeysController {
  constructor(
    private readonly keys: ApiKeyService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Permission("integrations", "view")
  list(@Ctx() ctx: RequestContext) {
    return this.keys.list(ctx.tenantId);
  }

  /** Returns the key once; only its hash is kept. */
  @Post()
  @Permission("integrations", "create")
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const { name } = parseInput(z.object({ name: z.string().trim().min(1).max(100) }), body);
    const created = await this.keys.create(ctx.tenantId, name);
    await this.audit.record(ctx, { action: "create", entityType: "api_key", entityId: created.id, after: { name } });
    return created;
  }

  @Delete(":id")
  @HttpCode(204)
  @Permission("integrations", "delete")
  async revoke(@Ctx() ctx: RequestContext, @Param("id") id: string) {
    await this.keys.revoke(ctx.tenantId, parseInput(z.string().uuid(), id));
    await this.audit.record(ctx, { action: "revoke", entityType: "api_key", entityId: id });
  }
}
