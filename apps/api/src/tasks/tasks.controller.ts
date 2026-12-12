import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ENTITY_TYPE_KEYS, TASK_STATUSES, taskInput, taskUpdateInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { TasksService } from "./tasks.service";

const listQuery = z.object({
  scope: z.enum(["mine", "all"]).default("mine"),
  status: z.enum(TASK_STATUSES).optional(),
  projectId: z.string().uuid().optional(),
  overdue: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  entityType: z.enum([...ENTITY_TYPE_KEYS, "approval_request"]).optional(),
  entityId: z.string().uuid().optional(),
});

/** Tasks (ADR 0022). Everyone sees and changes their own; the service filters by project access and role. */
@Controller("tasks")
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @SignedIn()
  list(@Ctx() ctx: RequestContext, @Query() query: unknown) {
    return this.tasks.list(ctx, parseInput(listQuery, query));
  }

  @Post()
  @SignedIn()
  create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.tasks.createByHand(ctx, parseInput(taskInput, body));
  }

  @Get(":taskId")
  @SignedIn()
  get(@Ctx() ctx: RequestContext, @Param("taskId") taskId: string) {
    return this.tasks.get(ctx, taskId);
  }

  @Patch(":taskId")
  @SignedIn()
  update(@Ctx() ctx: RequestContext, @Param("taskId") taskId: string, @Body() body: unknown) {
    return this.tasks.update(ctx, taskId, parseInput(taskUpdateInput, body));
  }
}
