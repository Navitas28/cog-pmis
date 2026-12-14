import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BuildingInput, CrossSectionInput, NodeSummary, SpaceModel, SpaceTimeline } from "@pmis/shared";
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
