import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { boqPairsInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { BoqPairingService } from "./boq-pairing.service";

/**
 * The pairing step of a BOQ import (plan C7): proposed pairs of the checked file's rows with the draft BOQ items, and
 * the pairs people confirm. Access follows the import batch (the import engine checks the BOQ module and the project);
 * the file rows' rates are shown only to roles that see them.
 */
@Controller("imports/batches/:batchId/boq-pairs")
export class BoqPairingController {
  constructor(private readonly pairing: BoqPairingService) {}

  @Get()
  @SignedIn()
  @Redact({ "file[]": "boq_item" })
  view(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string) {
    return this.pairing.view(ctx, batchId);
  }

  @Put()
  @SignedIn()
  @Redact({ "pairing.file[]": "boq_item" })
  save(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string, @Body() body: unknown) {
    return this.pairing.save(ctx, batchId, parseInput(boqPairsInput, body));
  }
}
