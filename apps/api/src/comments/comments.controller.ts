import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { commentInput, commentTaskInput, ENTITY_TYPE_KEYS } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { CommentsService } from "./comments.service";

const entityQuery = z.object({ entityType: z.enum(ENTITY_TYPE_KEYS), entityId: z.string().uuid() });
/** Records of one type in the project. */
const typeQuery = z.object({ entityType: z.enum(ENTITY_TYPE_KEYS) });

/**
 * Comments on records of a project (ADR 0022). Open to every signed-in person: the service allows only those who can
 * view the record's module.
 */
@Controller("projects/:projectId/comments")
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get()
  @SignedIn()
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    const q = parseInput(entityQuery, query);
    return this.comments.list(ctx, projectId, q.entityType, q.entityId);
  }

  @Post()
  @SignedIn()
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.comments.create(ctx, projectId, parseInput(commentInput, body));
  }

  /** People who can be mentioned on records of a type: members of the project who can open them. */
  @Get("people")
  @SignedIn()
  people(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return this.comments.people(ctx, projectId, parseInput(typeQuery, query).entityType);
  }

  /** How many comments each record of a type in the project has, by record id; records without comments are left out. */
  @Get("counts")
  @SignedIn()
  counts(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return this.comments.counts(ctx, projectId, parseInput(typeQuery, query).entityType);
  }

  /** The record a thread is about, by name, for the heading of a thread shown away from the record's own screen. */
  @Get("record")
  @SignedIn()
  record(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    const q = parseInput(entityQuery, query);
    return this.comments.record(ctx, projectId, q.entityType, q.entityId);
  }

  /** Turns the comment into a task about the same record. */
  @Post(":commentId/task")
  @SignedIn()
  toTask(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("commentId") commentId: string, @Body() body: unknown) {
    return this.comments.toTask(ctx, projectId, commentId, parseInput(commentTaskInput, body ?? {}));
  }
}
