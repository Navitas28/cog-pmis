import { Injectable } from "@nestjs/common";
import { scheduleCalendarOf } from "@pmis/shared";
import { SettingsService } from "../../settings/settings.service";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";

/** The project's schedule calendar has no holidays, so dates assume work on every working weekday. Counts 1 or 0. */
@Injectable()
@RegisterGapRule()
export class CalendarNoHolidaysRule implements GapRule<"calendar_no_holidays"> {
  readonly key = "calendar_no_holidays" as const;
  constructor(private readonly settings: SettingsService) {}

  async count(scope: GapRuleScope) {
    const settings = (await this.settings.ofProjects(scope.tenantId, [scope.projectId])).get(scope.projectId);
    if (!settings) return 0;
    return scheduleCalendarOf(settings).holidays.length ? 0 : 1;
  }
}
