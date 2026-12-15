import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { projectMembers, projects } from "../db/schema";

/** Loads a project the caller may access: same tenant, and project member unless their role sees every project (or an adapter calls). */
@Injectable()
export class ProjectAccessService {
  constructor(@InjectDb() private readonly db: Db) {}

  async get(ctx: RequestContext, projectId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw new NotFoundException("Project not found");
    const project = await this.db.query.projects.findFirst({
      where: and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)),
    });
    if (!project) throw new NotFoundException("Project not found");
    if (!ctx.access.allProjects) {
      const member = await this.db.query.projectMembers.findFirst({
        where: and(eq(projectMembers.projectId, projectId), eq(projectMembers.membershipId, ctx.membershipId ?? ""), eq(projectMembers.tenantId, ctx.tenantId)),
      });
      if (!member) throw new ForbiddenException("You are not a member of this project");
    }
    return project;
  }
}
