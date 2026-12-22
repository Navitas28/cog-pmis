import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module";
import { StatutoryController } from "./statutory.controller";
import { StatutoryService } from "./statutory.service";

/** Statutory approvals and their verified documents (ADR 0035). */
@Module({ imports: [NotificationsModule], controllers: [StatutoryController], providers: [StatutoryService], exports: [StatutoryService] })
export class StatutoryModule {}
