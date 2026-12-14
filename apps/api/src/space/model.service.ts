import { Injectable, NotImplementedException } from "@nestjs/common";
import type { BuildingInput, CrossSectionInput, SpaceModel } from "@pmis/shared";
import type { RequestContext } from "../common/request-context";

/**
 * The 3D model (domain model 18.2): the location tree with node shapes, the site and alignment, the cross-section.
 * Every query filters by tenant; access through ProjectAccessService.get.
 */
@Injectable()
export class SpaceModelService {
  /** GET /projects/:id/space. */
  get(_ctx: RequestContext, _projectId: string): Promise<SpaceModel> {
    throw new NotImplementedException("not implemented");
  }

  /**
   * PUT /projects/:id/space/buildings/:nodeId. Regenerates the `generated` shapes of the column node and its levels in
   * sort order, levels before the ground level below ground; never touches `dxf` or `ifc` shapes. Returns the model.
   */
  setBuilding(_ctx: RequestContext, _projectId: string, _nodeId: string, _input: BuildingInput): Promise<SpaceModel> {
    throw new NotImplementedException("not implemented");
  }

  /** PUT /projects/:id/space/cross-section. Layer keys must be layers of the project's pack. Returns the model. */
  setCrossSection(_ctx: RequestContext, _projectId: string, _input: CrossSectionInput): Promise<SpaceModel> {
    throw new NotImplementedException("not implemented");
  }
}
