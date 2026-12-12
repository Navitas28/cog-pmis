import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import { notificationPreferences } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { NotificationsService } from "./notifications.service";

const listQuery = z.object({
  unread: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().max(200).optional(),
});

/** The caller's own notifications and email choices (ADR 0022). Everyone has them, whatever their role. */
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** Newest first, a page at a time, with the unread count. */
  @Get()
  @SignedIn()
  list(@Ctx() ctx: RequestContext, @Query() query: unknown) {
    return this.notifications.list(ctx, parseInput(listQuery, query));
  }

  @Get("unread-count")
  @SignedIn()
  async unreadCount(@Ctx() ctx: RequestContext) {
    return { count: await this.notifications.unreadCount(ctx) };
  }

  @Post("read-all")
  @HttpCode(200)
  @SignedIn()
  readAll(@Ctx() ctx: RequestContext) {
    return this.notifications.markAllRead(ctx);
  }

  @Get("preferences")
  @SignedIn()
  preferences(@Ctx() ctx: RequestContext) {
    return this.notifications.preferences(ctx);
  }

  /** Replaces the caller's email choices; a kind left out follows the company setting. */
  @Put("preferences")
  @SignedIn()
  setPreferences(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.notifications.setPreferences(ctx, parseInput(notificationPreferences, body));
  }

  @Post(":notificationId/read")
  @HttpCode(200)
  @SignedIn()
  read(@Ctx() ctx: RequestContext, @Param("notificationId") id: string) {
    return this.notifications.markRead(ctx, id);
  }
}
