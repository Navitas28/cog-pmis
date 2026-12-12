/**
 * Where a record that comments, tasks and notifications point at is opened (ADR 0022).
 * Records with a screen of their own open there; the rest open on their list screen with the record's comment thread
 * in a drawer (the `thread` search parameter, read by RecordThreadDrawer in the app shell).
 */
import { APPROVAL_TASK_ENTITY, type EntityType, isEntityType } from "@pmis/shared";
import type { NotificationView, Task } from "./types";

export interface Target {
  to: string;
  params?: Record<string, string>;
  search?: Record<string, string>;
}

/** The `thread` search parameter: "boq_item:<id>". */
export const threadParam = (type: EntityType, id: string) => `${type}:${id}`;

export function parseThread(value: unknown): { type: EntityType; id: string } | null {
  if (typeof value !== "string") return null;
  const [type, id] = value.split(":");
  return type && id && isEntityType(type) ? { type, id } : null;
}

/** Screen each record type opens on. Null: the record has a screen of its own, see `recordTarget`. */
const LIST_SCREEN: Record<EntityType, string | null> = {
  project: "/projects/$projectId",
  location: "/projects/$projectId/locations",
  boq_item: "/projects/$projectId/boq",
  allocation: "/projects/$projectId/boq",
  variation: null,
  activity: "/projects/$projectId/schedule",
  measurement: null,
  running_bill: null,
  period: "/projects/$projectId/periods",
  task: null,
};

/** The screen of a record, or null when its type is not one the app opens. */
export function recordTarget(projectId: string, entityType: string, entityId: string): Target | null {
  if (entityType === APPROVAL_TASK_ENTITY) return { to: "/projects/$projectId/approvals/$requestId", params: { projectId, requestId: entityId } };
  if (!isEntityType(entityType)) return null;
  switch (entityType) {
    case "variation":
      return { to: "/projects/$projectId/variations/$variationId", params: { projectId, variationId: entityId } };
    case "measurement":
      return { to: "/projects/$projectId/measurements/$measurementId", params: { projectId, measurementId: entityId }, search: { thread: threadParam(entityType, entityId) } };
    case "running_bill":
      return { to: "/projects/$projectId/bills/$billId", params: { projectId, billId: entityId }, search: { thread: threadParam(entityType, entityId) } };
    case "task":
      return taskTarget(entityId);
    default:
      return { to: LIST_SCREEN[entityType]!, params: { projectId }, search: { thread: threadParam(entityType, entityId) } };
  }
}

/** The task screen with one task open. */
export const taskTarget = (taskId: string): Target => ({ to: "/tasks", search: { task: taskId } });

/** What a task is about: its record, else nothing. */
export const taskRecordTarget = (t: Task): Target | null => (t.projectId && t.entityType && t.entityId ? recordTarget(t.projectId, t.entityType, t.entityId) : null);

/** Where opening a notification goes: a task notification to the task, a mention to the record's thread. */
export function notificationTarget(n: NotificationView): Target {
  if (n.kind !== "mention" && n.taskId) return taskTarget(n.taskId);
  if (n.projectId && n.entityType && n.entityId) return recordTarget(n.projectId, n.entityType, n.entityId) ?? { to: "/notifications" };
  if (n.taskId) return taskTarget(n.taskId);
  return { to: "/notifications" };
}
