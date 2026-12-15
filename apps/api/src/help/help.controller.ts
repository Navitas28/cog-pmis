import { Body, Controller, Get, Param, Put, Query, StreamableFile } from "@nestjs/common";
import { helpChecklistInputSchema } from "@pmis/shared";
import fs from "node:fs";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn, TestCompanyOnly } from "../common/request-context";
import { HelpService } from "./help.service";

const searchQuery = z.object({ q: z.string().trim().min(2, "Type at least 2 characters").max(100, "Type at most 100 characters") });

/**
 * The help module (ADR 0028, ADR 0029): only for users of a test company, whatever their role; to everyone else it
 * answers 404, as if it were not there. The checklist is the caller's own; the team view is for the company's admins.
 */
@Controller("help")
@TestCompanyOnly()
export class HelpController {
  constructor(private readonly help: HelpService) {}

  @Get("guides")
  @SignedIn()
  guides() {
    return this.help.guides();
  }

  @Get("guides/:slug")
  @SignedIn()
  guide(@Param("slug") slug: string) {
    return this.help.guide(slug);
  }

  @Get("search")
  @SignedIn()
  search(@Query() query: unknown) {
    return this.help.search(parseInput(searchQuery, query).q);
  }

  @Get("routes")
  @SignedIn()
  routes() {
    return this.help.routes();
  }

  @Get("samples")
  @SignedIn()
  samples() {
    return this.help.sampleList();
  }

  @Get("samples/:name")
  @SignedIn()
  sample(@Param("name") name: string) {
    const s = this.help.sample(name);
    const file = fs.readFileSync(s.path);
    return new StreamableFile(file, { type: s.contentType, disposition: `attachment; filename="${s.name}"`, length: file.length });
  }

  @Get("checklist")
  @SignedIn()
  checklist(@Ctx() ctx: RequestContext) {
    return this.help.checklist(ctx);
  }

  @Get("checklist/team")
  @SignedIn()
  team(@Ctx() ctx: RequestContext) {
    return this.help.team(ctx);
  }

  @Put("checklist/:stepId")
  @SignedIn()
  setStep(@Ctx() ctx: RequestContext, @Param("stepId") stepId: string, @Body() body: unknown) {
    return this.help.setStep(ctx, stepId, parseInput(helpChecklistInputSchema, body));
  }
}
