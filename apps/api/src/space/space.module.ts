import { Module } from "@nestjs/common";
import { ModelController } from "./model.controller";
import { ModelService } from "./model.service";
import { NodeController } from "./node.controller";
import { NodeService } from "./node.service";
import { TimelineController } from "./timeline.controller";
import { TimelineService } from "./timeline.service";

/**
 * The 3D space (ADR 0027, domain model 18.2): the model of a project from its location tree and node shapes, the model
 * timeline, and the summary of one node. A view of the location tree; no business rule lives here.
 */
@Module({ controllers: [ModelController, TimelineController, NodeController], providers: [ModelService, TimelineService, NodeService] })
export class SpaceModule {}
