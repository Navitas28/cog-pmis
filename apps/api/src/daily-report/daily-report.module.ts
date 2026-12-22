import { Module } from "@nestjs/common";
import { MediaModule } from "../media/media.module";
import { ProgressModule } from "../progress/progress.module";
import { DailyReportController } from "./daily-report.controller";
import { DailyReportService } from "./daily-report.service";

/** The daily report and daily notes (domain model 12.5, ADR 0041): derived from progress, with photos through the media service. */
@Module({ imports: [ProgressModule, MediaModule], controllers: [DailyReportController], providers: [DailyReportService] })
export class DailyReportModule {}
