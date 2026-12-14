import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module";
import { GapsModule } from "../gaps/gaps.module";
import { ImportsModule } from "../imports/imports.module";
import { VariationsModule } from "../variations/variations.module";
import { AllocationImportAdapter } from "./allocation-import.adapter";
import { AllocationsService } from "./allocations.service";
import { BoqApproval } from "./boq-approval";
import { BoqImportAdapter } from "./boq-import.adapter";
import { BoqPairingController } from "./boq-pairing.controller";
import { BoqPairingService } from "./boq-pairing.service";
import { BoqController } from "./boq.controller";
import { BoqService } from "./boq.service";

@Module({ imports: [ApprovalsModule, VariationsModule, GapsModule, ImportsModule], controllers: [BoqController, BoqPairingController], providers: [BoqService, BoqPairingService, AllocationsService, AllocationImportAdapter, BoqApproval, BoqImportAdapter], exports: [BoqService, AllocationsService] })
export class BoqModule {}
