import { Module } from "@nestjs/common";
import { NotificationMailer } from "./notification-mailer";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";

/** In-app notifications, email delivery through jobs, and each person's channel choices (ADR 0022). */
@Module({ controllers: [NotificationsController], providers: [NotificationsService, NotificationMailer], exports: [NotificationsService] })
export class NotificationsModule {}
