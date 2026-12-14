import { Injectable, NotImplementedException } from "@nestjs/common";
import type { SpaceTimeline } from "@pmis/shared";
import type { RequestContext } from "../common/request-context";

/**
 * The model timeline (ADR 0027): a frame at each month end from the first planned or recorded date to the later of
 * today and the plan finish, plus today. A frame equals progress/locations?asOf and progress/linear?asOf for its date.
 */
@Injectable()
export class SpaceTimelineService {
  /** GET /projects/:id/space/timeline. */
  get(_ctx: RequestContext, _projectId: string): Promise<SpaceTimeline> {
    throw new NotImplementedException("not implemented");
  }
}
