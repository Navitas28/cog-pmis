import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module";
import { GapsModule } from "../gaps/gaps.module";
import { ScheduleModule } from "../schedule/schedule.module";
import { VariationsModule } from "../variations/variations.module";
import { BillApproval } from "./bill-approval";
import { BillsController, MeasurementsController } from "./billing.controller";
import { BillsService } from "./bills.service";
import { MeasurementApproval } from "./measurement-approval";
import { MeasurementsService } from "./measurements.service";

/**
 * Measurement book, payment terms, running bills and receipts (domain model 13, ADR 0013).
 * BillsService.ledger is what the cash forecast reads; measuredQuantities (measured.ts) is the measured quantity per
 * allocation as at a date.
 */
@Module({
  imports: [ApprovalsModule, VariationsModule, ScheduleModule, GapsModule],
  controllers: [MeasurementsController, BillsController],
  providers: [MeasurementsService, MeasurementApproval, BillsService, BillApproval],
  exports: [MeasurementsService, BillsService],
})
export class BillingModule {}
