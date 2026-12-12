import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "@/lib/api";
import type { Person } from "./types";

/** People who can be mentioned on, or given a task about, records of `entityType` in the project. */
export function usePeople(projectId: string | null | undefined, entityType: string, enabled = true) {
  return useQuery({
    queryKey: ["comment-people", projectId, entityType],
    queryFn: () => api.get<Person[]>(`/projects/${projectId}/comments/people?entityType=${entityType}`),
    enabled: !!projectId && enabled,
    staleTime: 60_000,
  });
}

/** Refreshes everything a comment, task or notification change can show up in. */
export function useCollaborationRefresh() {
  const qc = useQueryClient();
  return useCallback(() => Promise.all(["comments", "tasks", "task", "notifications", "portfolio", "period"].map((k) => qc.invalidateQueries({ queryKey: [k] }))), [qc]);
}

/** Today in the browser's timezone, as YYYY-MM-DD; with `days`, that many days later. */
export function isoDay(days = 0) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
