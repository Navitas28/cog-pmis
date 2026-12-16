import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import {
  approvalSubmitInput,
  clientInvoiceInput,
  clientOrderInput,
  clientPaymentInput,
  clientProposalInput,
  expenseInput,
  orderProgressInput,
  paymentEntryInput,
  proposalDecisionInput,
  proposalSendInput,
  purchaseRequestInput,
  vendorInvoiceInput,
  vendorOrderInput,
  vendorPaymentInput,
  vendorProposalInput,
} from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { ClientBillingService } from "./client-billing.service";
import { PurchaseRequestsService } from "./purchase-requests.service";
import { VendorInvoicesService } from "./vendor-invoices.service";
import { VendorOrdersService } from "./vendor-orders.service";
import { ExpensesService, VendorPaymentsService } from "./vendor-payments.service";
import { VendorProposalsService } from "./vendor-proposals.service";

const note = (body: unknown) => parseInput(approvalSubmitInput, body ?? {}).note;
const approvalRedact = { "": "approval_request", "steps[]": "approval_step" } as const;
const orderQuery = z.object({ orderId: z.string().optional() });
const invoiceQuery = z.object({ invoiceId: z.string().optional() });

/** Purchase requests: what site needs, approved before it is ordered (domain model 14). */
@Controller("projects/:projectId/purchase-requests")
export class PurchaseRequestsController {
  constructor(private readonly svc: PurchaseRequestsService) {}

  @Get() @Permission("purchase_requests", "view") @Redact({ "[]": "purchase_request" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.list(ctx, p); }

  @Get(":id") @Permission("purchase_requests", "view") @Redact({ "": "purchase_request" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.get(ctx, p, id); }

  @Post() @Permission("purchase_requests", "create") @Redact({ "": "purchase_request" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.create(ctx, p, parseInput(purchaseRequestInput, body)); }

  @Put(":id") @Permission("purchase_requests", "edit") @Redact({ "": "purchase_request" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.update(ctx, p, id, parseInput(purchaseRequestInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("purchase_requests", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.remove(ctx, p, id); }

  @Post(":id/cancel") @Permission("purchase_requests", "delete") @Redact({ "": "purchase_request" })
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.cancel(ctx, p, id); }

  @Post(":id/submit") @Permission("purchase_requests", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submit(ctx, p, id, note(body)); }
}

/** Offers vendors sent, recorded by staff. There is no bidding or comparison (ADR 0031). */
@Controller("projects/:projectId/vendor-proposals")
export class VendorProposalsController {
  constructor(private readonly svc: VendorProposalsService) {}

  @Get() @Permission("vendor_proposals", "view") @Redact({ "[]": "vendor_proposal" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.list(ctx, p); }

  @Get(":id") @Permission("vendor_proposals", "view") @Redact({ "": "vendor_proposal" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.get(ctx, p, id); }

  @Post() @Permission("vendor_proposals", "create") @Redact({ "": "vendor_proposal" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.create(ctx, p, parseInput(vendorProposalInput, body)); }

  @Put(":id") @Permission("vendor_proposals", "edit") @Redact({ "": "vendor_proposal" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.update(ctx, p, id, parseInput(vendorProposalInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("vendor_proposals", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.remove(ctx, p, id); }

  @Post(":id/submit") @Permission("vendor_proposals", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submit(ctx, p, id, note(body)); }
}

const orderRedact = { "[]": "vendor_order", "[].lines[]": "order_line" } as const;
const orderOneRedact = { "": "vendor_order", "lines[]": "order_line" } as const;

/** Vendor orders, what was received and executed on them, and the vendor scope and progress reports. */
@Controller("projects/:projectId")
export class VendorOrdersController {
  constructor(private readonly svc: VendorOrdersService) {}

  @Get("vendor-orders") @Permission("vendor_orders", "view") @Redact(orderRedact)
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.list(ctx, p); }

  @Get("vendor-scope") @Permission("vendor_orders", "view") @Redact({ "[]": "vendor_scope", "[].items[]": "vendor_scope" })
  scope(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.scope(ctx, p); }

  @Get("vendor-progress-report") @Permission("vendor_orders", "view")
  progressReport(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.progressReport(ctx, p); }

  @Get("vendor-orders/:id") @Permission("vendor_orders", "view") @Redact(orderOneRedact)
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.get(ctx, p, id); }

  @Post("vendor-orders") @Permission("vendor_orders", "create") @Redact(orderOneRedact)
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.create(ctx, p, parseInput(vendorOrderInput, body)); }

  @Put("vendor-orders/:id") @Permission("vendor_orders", "edit") @Redact(orderOneRedact)
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.update(ctx, p, id, parseInput(vendorOrderInput, body)); }

  @Delete("vendor-orders/:id") @HttpCode(204) @Permission("vendor_orders", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.remove(ctx, p, id); }

  @Post("vendor-orders/:id/submit") @Permission("vendor_orders", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submit(ctx, p, id, note(body)); }

  @Post("vendor-orders/:id/send") @Permission("vendor_orders", "edit") @Redact(orderOneRedact)
  send(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.send(ctx, p, id); }

  @Post("vendor-orders/:id/close") @Permission("vendor_orders", "edit") @Redact(orderOneRedact)
  close(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.close(ctx, p, id); }

  @Post("vendor-orders/:id/revise") @Permission("vendor_orders", "edit") @Redact(orderOneRedact)
  revise(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.revise(ctx, p, id); }

  @Post("vendor-orders/:id/cancel") @Permission("vendor_orders", "delete") @Redact(orderOneRedact)
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.cancel(ctx, p, id); }

  @Get("vendor-orders/:id/progress") @Permission("vendor_orders", "view")
  progress(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.progressEntries(ctx, p, id); }

  @Post("vendor-orders/:id/progress") @Permission("vendor_orders", "edit") @Redact(orderOneRedact)
  record(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.recordProgress(ctx, p, id, parseInput(orderProgressInput, body)); }
}

const invoiceRedact = { "[]": "vendor_invoice", "[].lines[]": "invoice_line" } as const;
const invoiceOneRedact = { "": "vendor_invoice", "lines[]": "invoice_line" } as const;

@Controller("projects/:projectId/vendor-invoices")
export class VendorInvoicesController {
  constructor(private readonly svc: VendorInvoicesService) {}

  @Get() @Permission("vendor_invoices", "view") @Redact(invoiceRedact)
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Query() q: unknown) { return this.svc.list(ctx, p, parseInput(orderQuery, q).orderId); }

  @Get(":id") @Permission("vendor_invoices", "view") @Redact(invoiceOneRedact)
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.get(ctx, p, id); }

  @Post() @Permission("vendor_invoices", "create") @Redact(invoiceOneRedact)
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.create(ctx, p, parseInput(vendorInvoiceInput, body)); }

  @Put(":id") @Permission("vendor_invoices", "edit") @Redact(invoiceOneRedact)
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.update(ctx, p, id, parseInput(vendorInvoiceInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("vendor_invoices", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.remove(ctx, p, id); }

  @Post(":id/cancel") @Permission("vendor_invoices", "delete") @Redact(invoiceOneRedact)
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.cancel(ctx, p, id); }

  @Post(":id/submit") @Permission("vendor_invoices", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submit(ctx, p, id, note(body)); }
}

@Controller("projects/:projectId/vendor-payments")
export class VendorPaymentsController {
  constructor(private readonly svc: VendorPaymentsService) {}

  @Get() @Permission("vendor_payments", "view") @Redact({ "[]": "vendor_payment" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Query() q: unknown) { return this.svc.list(ctx, p, parseInput(invoiceQuery, q).invoiceId); }

  @Get(":id") @Permission("vendor_payments", "view") @Redact({ "": "vendor_payment" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.get(ctx, p, id); }

  @Post() @Permission("vendor_payments", "create") @Redact({ "": "vendor_payment" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.create(ctx, p, parseInput(vendorPaymentInput, body)); }

  @Put(":id") @Permission("vendor_payments", "edit") @Redact({ "": "vendor_payment" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.update(ctx, p, id, parseInput(vendorPaymentInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("vendor_payments", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.remove(ctx, p, id); }

  @Post(":id/cancel") @Permission("vendor_payments", "delete") @Redact({ "": "vendor_payment" })
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.cancel(ctx, p, id); }

  @Post(":id/submit") @Permission("vendor_payments", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submit(ctx, p, id, note(body)); }

  @Post(":id/payment") @Permission("vendor_payments", "approve") @Redact({ "": "vendor_payment" })
  pay(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.recordPayment(ctx, p, id, parseInput(paymentEntryInput, body)); }
}

@Controller("projects/:projectId/expenses")
export class ExpensesController {
  constructor(private readonly svc: ExpensesService) {}

  @Get() @Permission("expenses", "view") @Redact({ "[]": "expense" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.list(ctx, p); }

  @Get(":id") @Permission("expenses", "view") @Redact({ "": "expense" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.get(ctx, p, id); }

  @Post() @Permission("expenses", "create") @Redact({ "": "expense" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.create(ctx, p, parseInput(expenseInput, body)); }

  @Put(":id") @Permission("expenses", "edit") @Redact({ "": "expense" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.update(ctx, p, id, parseInput(expenseInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("expenses", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.remove(ctx, p, id); }

  @Post(":id/cancel") @Permission("expenses", "delete") @Redact({ "": "expense" })
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.cancel(ctx, p, id); }

  @Post(":id/submit") @Permission("expenses", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submit(ctx, p, id, note(body)); }

  @Post(":id/payment") @Permission("expenses", "approve") @Redact({ "": "expense" })
  pay(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.recordPayment(ctx, p, id, parseInput(paymentEntryInput, body)); }
}

// ---------- Sell side ----------

const proposalRedact = { "[]": "client_proposal", "[].lines[]": "proposal_line" } as const;
const proposalOneRedact = { "": "client_proposal", "lines[]": "proposal_line" } as const;

@Controller("projects/:projectId/client-proposals")
export class ClientProposalsController {
  constructor(private readonly svc: ClientBillingService) {}

  @Get() @Permission("client_proposals", "view") @Redact(proposalRedact)
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.proposals(ctx, p); }

  @Get(":id") @Permission("client_proposals", "view") @Redact(proposalOneRedact)
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.proposal(ctx, p, id); }

  @Post() @Permission("client_proposals", "create") @Redact(proposalOneRedact)
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.createProposal(ctx, p, parseInput(clientProposalInput, body)); }

  @Put(":id") @Permission("client_proposals", "edit") @Redact(proposalOneRedact)
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.updateProposal(ctx, p, id, parseInput(clientProposalInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("client_proposals", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.removeProposal(ctx, p, id); }

  @Post(":id/submit") @Permission("client_proposals", "create") @Redact(approvalRedact)
  submit(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.submitProposal(ctx, p, id, note(body)); }

  @Post(":id/send") @Permission("client_proposals", "edit") @Redact(proposalOneRedact)
  send(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.sendProposal(ctx, p, id, parseInput(proposalSendInput, body).sentOn); }

  @Post(":id/decision") @Permission("client_proposals", "edit") @Redact(proposalOneRedact)
  decide(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.decideProposal(ctx, p, id, parseInput(proposalDecisionInput, body)); }
}

@Controller("projects/:projectId/client-orders")
export class ClientOrdersController {
  constructor(private readonly svc: ClientBillingService) {}

  @Get() @Permission("client_orders", "view") @Redact({ "[]": "client_order" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.orders(ctx, p); }

  @Get(":id") @Permission("client_orders", "view") @Redact({ "": "client_order" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.order(ctx, p, id); }

  @Post() @Permission("client_orders", "create") @Redact({ "": "client_order" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.createOrder(ctx, p, parseInput(clientOrderInput, body)); }

  @Put(":id") @Permission("client_orders", "edit") @Redact({ "": "client_order" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.updateOrder(ctx, p, id, parseInput(clientOrderInput, body)); }

  @Post(":id/close") @Permission("client_orders", "edit") @Redact({ "": "client_order" })
  close(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.setOrderStatus(ctx, p, id, "closed"); }

  @Post(":id/cancel") @Permission("client_orders", "delete") @Redact({ "": "client_order" })
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.setOrderStatus(ctx, p, id, "cancelled"); }
}

const clientInvoiceRedact = { "[]": "client_invoice" } as const;

@Controller("projects/:projectId/client-invoices")
export class ClientInvoicesController {
  constructor(private readonly svc: ClientBillingService) {}

  @Get() @Permission("client_invoices", "view") @Redact(clientInvoiceRedact)
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.invoices(ctx, p); }

  /** Certified bills still without an invoice. */
  @Get("invoiceable-bills") @Permission("client_invoices", "create") @Redact({ "[]": "client_invoice" })
  invoiceable(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.invoiceableBills(ctx, p); }

  @Get(":id") @Permission("client_invoices", "view") @Redact({ "": "client_invoice" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.invoice(ctx, p, id); }

  @Post() @Permission("client_invoices", "create") @Redact({ "": "client_invoice" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.createInvoice(ctx, p, parseInput(clientInvoiceInput, body)); }

  @Put(":id") @Permission("client_invoices", "edit") @Redact({ "": "client_invoice" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string, @Body() body: unknown) { return this.svc.updateInvoice(ctx, p, id, parseInput(clientInvoiceInput, body)); }

  @Delete(":id") @HttpCode(204) @Permission("client_invoices", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.removeInvoice(ctx, p, id); }

  @Post(":id/issue") @Permission("client_invoices", "edit") @Redact({ "": "client_invoice" })
  issue(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.issueInvoice(ctx, p, id); }

  @Post(":id/cancel") @Permission("client_invoices", "delete") @Redact({ "": "client_invoice" })
  cancel(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Param("id") id: string) { return this.svc.cancelInvoice(ctx, p, id); }
}

@Controller("projects/:projectId/client-payments")
export class ClientPaymentsController {
  constructor(private readonly svc: ClientBillingService) {}

  @Get() @Permission("client_payments", "view") @Redact({ "[]": "receipt" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") p: string) { return this.svc.payments(ctx, p); }

  @Post() @Permission("client_payments", "create") @Redact({ "[]": "receipt" })
  record(@Ctx() ctx: RequestContext, @Param("projectId") p: string, @Body() body: unknown) { return this.svc.recordPayment(ctx, p, parseInput(clientPaymentInput, body)); }
}
