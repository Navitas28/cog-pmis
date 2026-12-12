import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module";
import { TasksModule } from "../tasks/tasks.module";
import { CommentsController } from "./comments.controller";
import { CommentsService } from "./comments.service";

/** Comments with mentions on any record of a project (ADR 0022). */
@Module({ imports: [NotificationsModule, TasksModule], controllers: [CommentsController], providers: [CommentsService] })
export class CommentsModule {}
