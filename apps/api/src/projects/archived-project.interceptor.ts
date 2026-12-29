import { type CallHandler, ConflictException, type ExecutionContext, Injectable, type NestInterceptor } from "@nestjs/common";
import { ARCHIVED_PROJECT_STATUS, withLabels } from "@pmis/shared";
import { and, eq } from "drizzle-orm";
import type { Observable } from "rxjs";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { projects } from "../db/schema";

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Nothing in an archived project changes (domain model 20.5): every request that writes under
 * `/projects/:projectId` is refused with the reason. Reads still answer, so a direct link opens the project and says
 * it is archived. Deleting the whole project (ADR 0049) is the one change left. Runs after the auth guard, so the caller's tenant is known.
 */
@Injectable()
export class ArchivedProjectInterceptor implements NestInterceptor {
  constructor(@InjectDb() private readonly db: Db) {}

  async intercept(ec: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (ec.getType() !== "http") return next.handle();
    const req = ec.switchToHttp().getRequest<{ method: string; route?: { path?: string }; params?: Record<string, string>; ctx?: RequestContext }>();
    const projectId = req.params?.projectId;
    const deletesProject = req.method === "DELETE" && !!req.route?.path?.endsWith("/projects/:projectId");
    if (READS.has(req.method) || deletesProject || !req.ctx || !projectId || !isUuid(projectId)) return next.handle();
    const [project] = await this.db
      .select({ status: projects.status })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, req.ctx.tenantId)));
    if (project?.status === ARCHIVED_PROJECT_STATUS) {
      const { label } = await projectLabels(this.db, req.ctx.tenantId, projectId);
      throw new ConflictException(withLabels("This {project} is archived, so nothing in it can change.", label));
    }
    return next.handle();
  }
}
