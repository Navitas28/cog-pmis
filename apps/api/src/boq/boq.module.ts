import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module";
import { VariationsModule } from "../variations/variations.module";
import { AllocationImportAdapter } from "./allocation-import.adapter";
import { AllocationsService } from "./allocations.service";
import { BoqApproval } from "./boq-approval";
import { BoqController } from "./boq.controller";
import { BoqService } from "./boq.service";

@Module({ imports: [ApprovalsModule, VariationsModule], controllers: [BoqController], providers: [BoqService, AllocationsService, AllocationImportAdapter, BoqApproval], exports: [BoqService, AllocationsService] })
export class BoqModule {}
