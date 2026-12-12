import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module";
import { TaskReminders } from "./task-reminders";
import { TasksController } from "./tasks.controller";
import { TasksService } from "./tasks.service";

/** Tasks on any record, their assignment notices and overdue reminders (ADR 0022). Modules that create tasks import it. */
@Module({ imports: [NotificationsModule], controllers: [TasksController], providers: [TasksService, TaskReminders], exports: [TasksService] })
export class TasksModule {}
