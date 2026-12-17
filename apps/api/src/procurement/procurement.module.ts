import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module";
import { ClientBillingService } from "./client-billing.service";
import {
  ClientInvoicesController,
  ClientOrdersController,
  ClientPaymentsController,
  ClientProposalsController,
  ExpensesController,
  PurchaseRequestsController,
  VendorInvoicesController,
  VendorOrdersController,
  VendorPaymentsController,
  VendorProposalsController,
} from "./procurement.controller";
import { PurchaseRequestsService } from "./purchase-requests.service";
import { VendorInvoicesService } from "./vendor-invoices.service";
import { VendorOrdersService } from "./vendor-orders.service";
import { ExpensesService, VendorPaymentsService } from "./vendor-payments.service";
import { VendorProposalsService } from "./vendor-proposals.service";

/**
 * The Order stage and client billing (domain model 13 and 14, ADR 0032): purchase requests, vendor proposals, orders,
 * invoices, payments and expenses on the buy side; client proposals, orders, invoices and payments on the sell side.
 * Staff record vendors' and customers' documents; nobody outside the company signs in or bids.
 */
@Module({
  imports: [ApprovalsModule],
  controllers: [
    PurchaseRequestsController,
    VendorProposalsController,
    VendorOrdersController,
    VendorInvoicesController,
    VendorPaymentsController,
    ExpensesController,
    ClientProposalsController,
    ClientOrdersController,
    ClientInvoicesController,
    ClientPaymentsController,
  ],
  providers: [PurchaseRequestsService, VendorProposalsService, VendorOrdersService, VendorInvoicesService, VendorPaymentsService, ExpensesService, ClientBillingService],
  exports: [VendorOrdersService, ClientBillingService],
})
export class ProcurementModule {}
