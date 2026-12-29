import { Module } from "@nestjs/common";
import { AssistantModule } from "./assistant/assistant.module";
import { AuthModule } from "./auth/auth.module";
import { BillingModule } from "./billing/billing.module";
import { BoqModule } from "./boq/boq.module";
import { CashFlowModule } from "./cashflow/cash-flow.module";
import { CommentsModule } from "./comments/comments.module";
import { CommonModule } from "./common/common.module";
import { DbModule } from "./common/db.module";
import { ExportsModule } from "./exports/exports.module";
import { GapsModule } from "./gaps/gaps.module";
import { ImportsModule } from "./imports/imports.module";
import { MediaModule } from "./media/media.module";
import { DailyReportModule } from "./daily-report/daily-report.module";
import { SnagsModule } from "./snags/snags.module";
import { DesignModule } from "./design/design.module";
import { SpaceModule } from "./space/space.module";
import { SpatialModule } from "./spatial/spatial.module";
import { LocationsModule } from "./locations/locations.module";
import { HealthModule } from "./health/health.module";
import { HelpModule } from "./help/help.module";
import { HomeModule } from "./home/home.module";
import { JobsModule } from "./jobs/jobs.module";
import { EmailModule } from "./notify/email/email.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { PeriodsModule } from "./periods/periods.module";
import { ProcurementModule } from "./procurement/procurement.module";
import { TasksModule } from "./tasks/tasks.module";
import { ObservationsModule } from "./observations/observations.module";
import { ItemPositionModule } from "./position/item-position.module";
import { ProgressModule } from "./progress/progress.module";
import { ProjectImportsModule } from "./project-imports/project-imports.module";
import { ProjectsModule } from "./projects/projects.module";
import { RolesModule } from "./roles/roles.module";
import { ScheduleModule } from "./schedule/schedule.module";
import { SettingsModule } from "./settings/settings.module";
import { StatutoryModule } from "./statutory/statutory.module";
import { StorageModule } from "./storage/storage.service";

@Module({
  imports: [DbModule, JobsModule, EmailModule, CommonModule, AuthModule, ProjectsModule, SettingsModule, LocationsModule, BoqModule, StorageModule, MediaModule, StatutoryModule, SpatialModule, SpaceModule, ScheduleModule, ProgressModule, ObservationsModule, CashFlowModule, ItemPositionModule, PeriodsModule, TasksModule, CommentsModule, NotificationsModule, HomeModule, BillingModule, ProcurementModule, RolesModule, ExportsModule, ImportsModule, ProjectImportsModule, GapsModule, SnagsModule, DailyReportModule, DesignModule, HelpModule, HealthModule, AssistantModule],
})
export class AppModule {}
