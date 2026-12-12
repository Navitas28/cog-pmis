import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { approvalSubmitInput, SIDES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { AllocationsService } from "./allocations.service";
import { BOQ_FIELDS } from "./boq-excel";
import { BoqService, IMPORT_MODES } from "./boq.service";

const MAX_UPLOAD = 15 * 1024 * 1024;
const upload = FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD } });

const importOptions = z.object({
  sheet: z.string().optional(),
  headerRow: z.coerce.number().int().min(0),
  mapping: z.preprocess(
    (v) => (typeof v === "string" ? JSON.parse(v) : v),
    z.partialRecord(z.enum(BOQ_FIELDS), z.number().int().min(0)),
  ),
  mode: z.enum(IMPORT_MODES).optional(),
  locationColumns: z.preprocess(
    (v) => (typeof v === "string" ? (v ? JSON.parse(v) : undefined) : v),
    z.record(z.string().regex(/^\d+$/), z.string().uuid()).optional(),
  ),
});

const nullableNum = z.number().nonnegative().nullable().optional();
const updateItem = z.object({
  name: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(4000).nullable().optional(),
  category: z.string().max(100).nullable().optional(),
  unit: z.string().max(30).nullable().optional(),
  quantity: nullableNum,
  rate: nullableNum,
  budgetQuantity: nullableNum,
  budgetRate: nullableNum,
});
const createItem = z.object({
  parentId: z.string().uuid().nullish(),
  code: z.string().trim().max(40).optional(),
  name: z.string().trim().min(1).max(500),
  unit: z.string().max(30).nullable().optional(),
  quantity: nullableNum,
  rate: nullableNum,
});
const allocationInput = z.object({
  boqItemId: z.string().uuid(),
  locationNodeId: z.string().uuid(),
  quantity: z.number().positive(),
  fromChainage: z.number().nonnegative().optional(),
  toChainage: z.number().nonnegative().optional(),
  side: z.enum(SIDES).optional(),
  layer: z.string().optional(),
});

function requireFile(file?: Express.Multer.File): Buffer {
  if (!file) throw new BadRequestException("Attach an Excel file");
  return file.buffer;
}

@Controller("projects/:projectId")
export class BoqController {
  constructor(
    private readonly boq: BoqService,
    private readonly allocations: AllocationsService,
  ) {}

  @Get("boq")
  @Permission("boq", "view")
  @Redact({ "[]": "boq_item" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.boq.list(ctx, projectId);
  }

  /** The BOQ as an Excel file. Money columns follow the caller's field visibility (ADR 0019). */
  @Get("boq/export")
  @Permission("boq", "export")
  async export(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    const { file, fileName } = await this.boq.exportWorkbook(ctx, projectId);
    return new StreamableFile(file, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", disposition: `attachment; filename="${fileName}"`, length: file.length });
  }

  @Post("boq/import/analyse")
  @HttpCode(200)
  @UseInterceptors(upload)
  @Permission("boq", "create")
  analyse(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body("sheet") sheet?: string) {
    return this.boq.analyse(ctx, projectId, requireFile(file), sheet || undefined);
  }

  @Post("boq/import/preview")
  @HttpCode(200)
  @UseInterceptors(upload)
  @Permission("boq", "create")
  @Redact({ "": "boq_import_preview", "items[]": "boq_import_row" })
  preview(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.boq.preview(ctx, projectId, requireFile(file), parseInput(importOptions, body));
  }

  @Post("boq/import/commit")
  @UseInterceptors(upload)
  @Permission("boq", "create")
  @Redact({ "": "boq_import_preview" })
  commit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.boq.commit(ctx, projectId, requireFile(file), { ...parseInput(importOptions, body), fileName: file?.originalname });
  }

  /** Every BOQ import, newest first (ADR 0012). */
  @Get("boq/revisions")
  @Permission("boq", "view")
  revisions(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.boq.revisions(ctx, projectId);
  }

  @Post("boq/items")
  @Permission("boq", "create")
  @Redact({ "": "boq_item" })
  createItem(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.boq.create(ctx, projectId, parseInput(createItem, body));
  }

  @Patch("boq/items/:itemId")
  @Permission("boq", "edit")
  @Redact({ "": "boq_item" })
  updateItem(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("itemId") itemId: string, @Body() body: unknown) {
    return this.boq.update(ctx, projectId, itemId, parseInput(updateItem, body));
  }

  @Delete("boq/items/:itemId")
  @HttpCode(204)
  @Permission("boq", "delete")
  removeItem(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("itemId") itemId: string) {
    return this.boq.remove(ctx, projectId, itemId);
  }

  /** Submits the draft items for confirmation through the approval engine (ADR 0011). */
  @Post("boq/submit")
  @Permission("boq", "edit")
  @Redact({ "": "approval_request" })
  submit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.boq.submitForApproval(ctx, projectId, parseInput(approvalSubmitInput, body ?? {}).note);
  }

  @Get("allocations")
  @Permission("boq", "view")
  @Redact({ "[]": "allocation" })
  listAllocations(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("boqItemId") boqItemId?: string, @Query("locationNodeId") locationNodeId?: string) {
    return this.allocations.list(ctx, projectId, { boqItemId, locationNodeId });
  }

  @Post("allocations")
  @Permission("boq", "create")
  createAllocation(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.allocations.create(ctx, projectId, parseInput(allocationInput, body));
  }

  @Post("allocations/distribute")
  @Permission("boq", "create")
  distribute(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    const input = parseInput(z.object({ boqItemId: z.string().uuid(), parentNodeId: z.string().uuid(), nodeType: z.string().min(1), layer: z.string().optional() }), body);
    return this.allocations.distribute(ctx, projectId, input);
  }

  @Patch("allocations/:allocationId")
  @Permission("boq", "edit")
  updateAllocation(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("allocationId") id: string, @Body() body: unknown) {
    return this.allocations.update(ctx, projectId, id, parseInput(z.object({ quantity: z.number().positive() }), body));
  }

  @Delete("allocations/:allocationId")
  @HttpCode(204)
  @Permission("boq", "delete")
  removeAllocation(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("allocationId") id: string) {
    return this.allocations.remove(ctx, projectId, id);
  }
}
