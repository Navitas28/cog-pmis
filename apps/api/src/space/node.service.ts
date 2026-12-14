import { Injectable, NotImplementedException } from "@nestjs/common";
import type { NodeSummary } from "@pmis/shared";
import type { RequestContext } from "../common/request-context";

/**
 * The node summary (ADR 0027): progress, BOQ allocations, activities, observations, hindrances and task and comment
 * counts of a node's subtree (`path <@`), the same figures as the progress, BOQ and schedule screens.
 */
@Injectable()
export class SpaceNodeService {
  /** GET /projects/:id/space/nodes/:nodeId. */
  get(_ctx: RequestContext, _projectId: string, _nodeId: string): Promise<NodeSummary> {
    throw new NotImplementedException("not implemented");
  }
}
