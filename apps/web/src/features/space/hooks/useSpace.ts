import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BuildingInput, CrossSectionInput, LayerRole, ManualRegionInput, MappingInput, MappingResult, MappingView, NodeSummary, PlacementInput, PlansResponse, SpaceModel, SpaceTimeline } from "@pmis/shared";
import { api } from "@/lib/api";

/** Query keys of the 3D space. Recording progress invalidates the timeline and node summaries. */
export const spaceKeys = {
  model: (projectId: string) => ["space", projectId] as const,
  timeline: (projectId: string) => ["space-timeline", projectId] as const,
  node: (projectId: string, nodeId: string) => ["space-node", projectId, nodeId] as const,
  /** Every node summary of a project, for invalidation. */
  nodes: (projectId: string) => ["space-node", projectId] as const,
};

/** GET /projects/:id/space. */
export function useSpaceModel(projectId: string) {
  return useQuery({ queryKey: spaceKeys.model(projectId), queryFn: () => api.get<SpaceModel>(`/projects/${projectId}/space`) });
}

/** Plans placed on levels (plan slice 5). */
export const planKeys = { all: (projectId: string) => ["space-plans", projectId] as const };

/** GET /projects/:id/space/plans: the placements and the reference points of the columns. `enabled` is false for a road. */
export function usePlans(projectId: string, enabled = true) {
  return useQuery({ queryKey: planKeys.all(projectId), queryFn: () => api.get<PlansResponse>(`/projects/${projectId}/space/plans`), enabled });
}

/** PUT /projects/:id/space/plans: places a drawing on levels; the placements come back. */
export function usePlacePlan(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PlacementInput) => api.put<PlansResponse>(`/projects/${projectId}/space/plans`, input),
    onSuccess: (plans) => qc.setQueryData(planKeys.all(projectId), plans),
  });
}

/** GET the mapping screen's data of a placement; `roles` tries layer roles out before they are saved. */
export function useMapping(projectId: string, placementId: string, roles: Record<string, LayerRole>) {
  const key = JSON.stringify(roles);
  return useQuery({
    queryKey: [...planKeys.all(projectId), "mapping", placementId, key],
    queryFn: () => api.get<MappingView>(`/projects/${projectId}/space/plans/${placementId}/mapping${key === "{}" ? "" : `?roles=${encodeURIComponent(key)}`}`),
    placeholderData: (prev) => prev,
  });
}

/** After a mapping changes shapes: the model, the plans and every node summary are stale. */
function useMappingRefresh(projectId: string) {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: spaceKeys.model(projectId) }), qc.invalidateQueries({ queryKey: planKeys.all(projectId) }), qc.invalidateQueries({ queryKey: spaceKeys.nodes(projectId) })]);
}

/** PUT the mapping of a placement: roles, pattern and region matches; the shapes are written. */
export function useSaveMapping(projectId: string, placementId: string) {
  const refresh = useMappingRefresh(projectId);
  return useMutation({ mutationFn: (input: MappingInput) => api.put<MappingResult>(`/projects/${projectId}/space/plans/${placementId}/mapping`, input), onSuccess: refresh });
}

/** POST a room picked inside by hand; the mapping screen's data is read again. */
export function useAddRegion(projectId: string, placementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ManualRegionInput) => api.post<MappingView>(`/projects/${projectId}/space/plans/${placementId}/regions`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...planKeys.all(projectId), "mapping", placementId] }),
  });
}

/** DELETE a picked room, with its mapping and shape. */
export function useRemoveRegion(projectId: string, placementId: string) {
  const refresh = useMappingRefresh(projectId);
  return useMutation({ mutationFn: (key: string) => api.del<MappingView>(`/projects/${projectId}/space/plans/${placementId}/regions/${key}`), onSuccess: refresh });
}

/** POST: moves a placement to the newest prepared version and applies its mapping again. */
export function useUpdatePlan(projectId: string) {
  const refresh = useMappingRefresh(projectId);
  return useMutation({ mutationFn: (placementId: string) => api.post<MappingResult>(`/projects/${projectId}/space/plans/${placementId}/update`, {}), onSuccess: refresh });
}

/** DELETE /projects/:id/space/plans/:id. */
export function useRemovePlan(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<PlansResponse>(`/projects/${projectId}/space/plans/${id}`),
    // The plan's shapes go with it.
    onSuccess: (plans) => {
      qc.setQueryData(planKeys.all(projectId), plans);
      void qc.invalidateQueries({ queryKey: spaceKeys.model(projectId) });
    },
  });
}

/** GET /projects/:id/space/timeline. */
export function useSpaceTimeline(projectId: string) {
  return useQuery({ queryKey: spaceKeys.timeline(projectId), queryFn: () => api.get<SpaceTimeline>(`/projects/${projectId}/space/timeline`) });
}

/** GET /projects/:id/space/nodes/:nodeId; idle without a node. */
export function useSpaceNode(projectId: string, nodeId: string | null) {
  return useQuery({
    queryKey: spaceKeys.node(projectId, nodeId ?? ""),
    queryFn: () => api.get<NodeSummary>(`/projects/${projectId}/space/nodes/${nodeId}`),
    enabled: nodeId !== null,
  });
}

/** PUT /projects/:id/space/buildings/:nodeId: the answers regenerate the column's shapes; the model comes back. */
export function useSaveBuilding(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, input }: { nodeId: string; input: BuildingInput }) => api.put<SpaceModel>(`/projects/${projectId}/space/buildings/${nodeId}`, input),
    onSuccess: (model) => qc.setQueryData(spaceKeys.model(projectId), model),
  });
}

/** PUT /projects/:id/space/cross-section; the model comes back. */
export function useSaveCrossSection(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CrossSectionInput) => api.put<SpaceModel>(`/projects/${projectId}/space/cross-section`, input),
    onSuccess: (model) => qc.setQueryData(spaceKeys.model(projectId), model),
  });
}
