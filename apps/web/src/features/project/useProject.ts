import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { api } from "@/lib/api";
import type { Project } from "@/lib/types";

export function useProjectId(): string {
  return (useParams({ strict: false }) as { projectId: string }).projectId;
}

export function useProject() {
  const projectId = useProjectId();
  return useQuery({ queryKey: ["project", projectId], queryFn: () => api.get<Project>(`/projects/${projectId}`) });
}
