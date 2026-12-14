import { Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { GapsController } from "./gaps.controller";
import { GapsService } from "./gaps.service";
import { ActivityPendingLinkRule } from "./rules/activity-pending-link.rule";
import { BaselineNoValueRule } from "./rules/baseline-no-value.rule";
import { BoqItemNoQuantityRule } from "./rules/boq-item-no-quantity.rule";
import { BoqItemNoRateRule } from "./rules/boq-item-no-rate.rule";
import { BoqItemNoUnitRule } from "./rules/boq-item-no-unit.rule";
import { CalendarNoHolidaysRule } from "./rules/calendar-no-holidays.rule";
import { ContractNoCustomerRule } from "./rules/contract-no-customer.rule";
import { LocationNoAllocationsRule } from "./rules/location-no-allocations.rule";
import { NoBaselineRule } from "./rules/no-baseline.rule";

/**
 * Data gaps (ADR 0026): the gap rules, found at start by their @RegisterGapRule() mark, and GapsService. Modules with
 * a guarded action import this module and call GapsService.require.
 */
@Module({
  imports: [DiscoveryModule],
  controllers: [GapsController],
  providers: [
    GapsService,
    BoqItemNoRateRule,
    BoqItemNoQuantityRule,
    BoqItemNoUnitRule,
    ContractNoCustomerRule,
    ActivityPendingLinkRule,
    NoBaselineRule,
    BaselineNoValueRule,
    CalendarNoHolidaysRule,
    LocationNoAllocationsRule,
  ],
  exports: [GapsService],
})
export class GapsModule {}
