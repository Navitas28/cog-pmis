import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { EntityType } from "@pmis/shared";
import { useCallback } from "react";
import { api } from "@/lib/api";
import { type Target, threadParam } from "./records";
import type { CommentView, Person } from "./types";

/** The comments on one record, oldest first. The comment panel and the comments button share this query. */
export function useCommentThread(projectId: string, entityType: EntityType, entityId: string, enabled = true) {
  return useQuery({
    queryKey: ["comments", projectId, entityType, entityId],
    queryFn: () => api.get<CommentView[]>(`/projects/${projectId}/comments?entityType=${entityType}&entityId=${entityId}`),
    enabled,
  });
}

/**
 * How many comments each record of a type in the project has, by record id (records without comments are absent).
 * One request for a whole list screen; under the "comments" key, so posting a comment refreshes it.
 */
export function useCommentCounts(projectId: string, entityType: EntityType, enabled = true) {
  return useQuery({
    queryKey: ["comments", "counts", projectId, entityType],
    queryFn: () => api.get<Record<string, number>>(`/projects/${projectId}/comments/counts?entityType=${entityType}`),
    enabled,
    staleTime: 30_000,
  });
}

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

/** Goes to a target (records.ts), optionally replacing the current history entry. */
export function useGoTo() {
  const navigate = useNavigate();
  return useCallback((t: Target, replace = false) => navigate({ to: t.to, params: t.params as never, search: t.search as never, replace }), [navigate]);
}

/** Opens a record's comment thread over the current screen, or closes it (null), through the `thread` search parameter. */
export function useThread() {
  const navigate = useNavigate();
  return useCallback(
    (record: { type: EntityType; id: string } | null) =>
      navigate({ to: ".", search: ((prev: Record<string, unknown>) => ({ ...prev, thread: record ? threadParam(record.type, record.id) : undefined })) as never, replace: !record }),
    [navigate],
  );
}

/** Today in the browser's timezone, as YYYY-MM-DD; with `days`, that many days later. */
export function isoDay(days = 0) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
