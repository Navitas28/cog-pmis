import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { approvalSubmitInput, billCertifyInput, billClaimsInput, billCreateInput, billReopenInput, MEASUREMENT_STATUSES, measurementInput, paymentTerms, receiptInput, receiptReversalInput, retentionReleaseInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { BillsService } from "./bills.service";
import { MeasurementsService } from "./measurements.service";

const measurementQuery = z.object({ status: z.enum(MEASUREMENT_STATUSES).optional(), allocationId: z.string().optional() });

/** Measurement book entries (domain model 13). Anyone on the project records them; a checker approves (ADR 0011). */
@Controller("projects/:projectId/measurements")
export class MeasurementsController {
  constructor(private readonly measurements: MeasurementsService) {}

  @Get()
  @Permission("measurements", "view")
  @Redact({ "[]": "measurement" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() q: unknown) {
    return this.measurements.list(ctx, projectId, parseInput(measurementQuery, q));
  }

  @Post()
  @Permission("measurements", "create")
  @Redact({ "": "measurement" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.measurements.create(ctx, projectId, parseInput(measurementInput, body));
  }

  /** Reported quantities not in the measurement book yet, to start measurements from. */
  @Get("ready")
  @Permission("measurements", "view")
  ready(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.measurements.ready(ctx, projectId);
  }

  @Get(":id")
  @Permission("measurements", "view")
  @Redact({ "": "measurement" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.measurements.get(ctx, projectId, id);
  }

  @Put(":id")
  @Permission("measurements", "create")
  @Redact({ "": "measurement" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.measurements.update(ctx, projectId, id, parseInput(measurementInput, body));
  }

  @Delete(":id")
  @HttpCode(204)
  @Permission("measurements", "create")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.measurements.remove(ctx, projectId, id);
  }

  @Post(":id/submit")
  @Permission("measurements", "create")
  @Redact({ "": "approval_request", "steps[]": "approval_step" })
  submit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.measurements.submit(ctx, projectId, id, parseInput(approvalSubmitInput, body ?? {}).note);
  }
}

/** Running bills, payment terms and receipts of a project's customer contract (domain model 13, ADR 0013). */
@Controller("projects/:projectId")
export class BillsController {
  constructor(private readonly bills: BillsService) {}

  @Get("payment-terms")
  @Permission("bills", "view")
  @Redact({ terms: "payment_terms" })
  terms(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.bills.terms(ctx, projectId);
  }

  @Put("payment-terms")
  @Permission("bills", "edit")
  @Redact({ terms: "payment_terms" })
  updateTerms(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.bills.updateTerms(ctx, projectId, parseInput(paymentTerms, body));
  }

  @Get("bills")
  @Permission("bills", "view")
  @Redact({ "[]": "bill", "[].terms": "payment_terms" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.bills.list(ctx, projectId);
  }

  /** Every bill with copied terms, due dates, deductions, receipts and retention release dates (for the cash forecast). */
  @Get("bills/ledger")
  @Permission("bills", "view")
  @Redact({ currentTerms: "payment_terms", "bills[]": "bill", "bills[].terms": "payment_terms", "bills[].receipts[]": "receipt", "otherReceipts[]": "receipt" })
  ledger(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.bills.ledger(ctx, projectId);
  }

  @Post("bills")
  @Permission("bills", "create")
  @Redact({ "": "bill", terms: "payment_terms", "lines[]": "bill_line", "receipts[]": "receipt" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.bills.create(ctx, projectId, parseInput(billCreateInput, body));
  }

  @Get("bills/:id")
  @Permission("bills", "view")
  @Redact({ "": "bill", terms: "payment_terms", "lines[]": "bill_line", "receipts[]": "receipt" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.bills.get(ctx, projectId, id);
  }

  @Patch("bills/:id/claims")
  @Permission("bills", "edit")
  @Redact({ "": "bill", terms: "payment_terms", "lines[]": "bill_line", "receipts[]": "receipt" })
  claims(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.bills.updateClaims(ctx, projectId, id, parseInput(billClaimsInput, body));
  }

  @Delete("bills/:id")
  @HttpCode(204)
  @Permission("bills", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.bills.remove(ctx, projectId, id);
  }

  @Post("bills/:id/submit")
  @Permission("bills", "edit")
  @Redact({ "": "approval_request", "steps[]": "approval_step" })
  submit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.bills.submit(ctx, projectId, id, parseInput(approvalSubmitInput, body ?? {}).note);
  }

  @Post("bills/:id/certify")
  @Permission("bills", "edit")
  @Redact({ "": "bill", terms: "payment_terms", "lines[]": "bill_line", "receipts[]": "receipt" })
  certify(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.bills.certify(ctx, projectId, id, parseInput(billCertifyInput, body));
  }

  /** Undoing a record needs the delete action, as reversing a payment does. */
  @Post("bills/:id/reopen")
  @Permission("bills", "delete")
  @Redact({ "": "bill", terms: "payment_terms", "lines[]": "bill_line", "receipts[]": "receipt" })
  reopen(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.bills.reopen(ctx, projectId, id, parseInput(billReopenInput, body).reason);
  }

  @Get("receipts")
  @Permission("bills", "view")
  @Redact({ "[]": "receipt" })
  receipts(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.bills.receipts(ctx, projectId);
  }

  @Post("receipts")
  @Permission("bills", "create")
  @Redact({ "": "receipt" })
  addReceipt(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.bills.addReceipt(ctx, projectId, parseInput(receiptInput, body));
  }

  @Post("retention-releases")
  @Permission("bills", "create")
  @Redact({ "[]": "receipt" })
  addRetentionRelease(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.bills.addRetentionRelease(ctx, projectId, parseInput(retentionReleaseInput, body));
  }

  /** Taking money back off the books needs the delete action, above the create that records it. */
  @Post("receipts/:id/reverse")
  @Permission("bills", "delete")
  @Redact({ "[]": "receipt" })
  reverseReceipt(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.bills.reverseReceipt(ctx, projectId, id, parseInput(receiptReversalInput, body).reason);
  }
}
