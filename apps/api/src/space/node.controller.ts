import { Controller, Get, Param } from "@nestjs/common";
import { NODE_SUMMARY_REDACTION } from "@pmis/shared";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SpaceNodeService } from "./node.service";

/** Everything about one node and its subtree, for the 3D space's side panel. */
@Controller("projects/:projectId/space/nodes")
export class SpaceNodeController {
  constructor(private readonly nodes: SpaceNodeService) {}

  @Get(":nodeId")
  @Permission("progress", "view")
  @Redact(NODE_SUMMARY_REDACTION)
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("nodeId") nodeId: string) {
    return this.nodes.get(ctx, projectId, nodeId);
  }
}
