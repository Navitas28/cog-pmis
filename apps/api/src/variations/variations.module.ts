import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module";
import { VariationApproval } from "./variation-approval";
import { VariationsController } from "./variations.controller";
import { VariationsService } from "./variations.service";

/** Variations (ADR 0012). The BOQ module imports it for re-imports and the allocation limit. */
@Module({ imports: [ApprovalsModule], controllers: [VariationsController], providers: [VariationsService, VariationApproval], exports: [VariationsService] })
export class VariationsModule {}
