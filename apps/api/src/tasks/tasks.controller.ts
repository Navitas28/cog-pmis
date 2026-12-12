import { Body, Controller, Get, Param, Patch, Query } from "@nestjs/common";
import { TASK_STATUSES, taskUpdateInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { TasksService } from "./tasks.service";

const listQuery = z.object({ scope: z.enum(["mine", "all"]).default("mine"), status: z.enum(TASK_STATUSES).optional(), projectId: z.string().uuid().optional() });

@Controller("tasks")
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @SignedIn()
  list(@Ctx() ctx: RequestContext, @Query() query: unknown) {
    return this.tasks.list(ctx, parseInput(listQuery, query));
  }

  @Patch(":taskId")
  @SignedIn()
  update(@Ctx() ctx: RequestContext, @Param("taskId") taskId: string, @Body() body: unknown) {
    return this.tasks.setStatus(ctx, taskId, parseInput(taskUpdateInput, body).status);
  }
}
