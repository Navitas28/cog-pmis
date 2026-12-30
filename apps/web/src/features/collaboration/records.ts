/**
 * Where a record that comments, tasks and notifications point at is opened (ADR 0022).
 * Records with a screen of their own open there; the rest open on their list screen with the record's comment thread
 * in a drawer (the `thread` search parameter, read by RecordThreadDrawer in the app shell).
 */
import { APPROVAL_TASK_ENTITY, type EntityType, isEntityType, STATUTORY_APPROVAL_ENTITY, STATUTORY_DOCUMENT_ENTITY } from "@pmis/shared";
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

/** Where each record type opens: one entry per type, so a new type is one line here. */
const OPENS: Record<EntityType, (projectId: string, id: string) => Target> = {
  project: (projectId, id) => onList("/projects/$projectId", projectId, "project", id),
  location: (projectId, id) => onList("/projects/$projectId/locations", projectId, "location", id),
  boq_item: (projectId, id) => onList("/projects/$projectId/boq", projectId, "boq_item", id),
  allocation: (projectId, id) => onList("/projects/$projectId/boq", projectId, "allocation", id),
  // The variation screen shows its own comments.
  variation: (projectId, id) => ({ to: "/projects/$projectId/variations/$variationId", params: { projectId, variationId: id } }),
  activity: (projectId, id) => onList("/projects/$projectId/schedule", projectId, "activity", id),
  measurement: (projectId, id) => ({ to: "/projects/$projectId/measurements/$measurementId", params: { projectId, measurementId: id }, search: { thread: threadParam("measurement", id) } }),
  running_bill: (projectId, id) => ({ to: "/projects/$projectId/bills/$billId", params: { projectId, billId: id }, search: { thread: threadParam("running_bill", id) } }),
  period: (projectId, id) => onList("/projects/$projectId/periods", projectId, "period", id),
  // Order stage and client billing records open their modal on their tab (ADR 0032).
  purchase_request: (projectId, id) => orderTarget(projectId, "requests", id),
  vendor_proposal: (projectId, id) => orderTarget(projectId, "proposals", id),
  vendor_order: (projectId, id) => orderTarget(projectId, "orders", id),
  vendor_invoice: (projectId, id) => orderTarget(projectId, "invoices", id),
  vendor_payment: (projectId, id) => orderTarget(projectId, "payments", id),
  expense: (projectId, id) => orderTarget(projectId, "expenses", id),
  client_proposal: (projectId, id) => clientTarget(projectId, "proposals", id),
  client_order: (projectId, id) => clientTarget(projectId, "orders", id),
  client_invoice: (projectId, id) => clientTarget(projectId, "invoices", id),
  // The snag screen shows its own comments.
  snag: (projectId, id) => ({ to: "/projects/$projectId/snags/$snagId", params: { projectId, snagId: id } }),
  // The design file screen shows its own comments.
  design_file: (projectId, id) => ({ to: "/projects/$projectId/design/$fileId", params: { projectId, fileId: id } }),
  // A task's comments are in its drawer on the task screen.
  task: (_projectId, id) => taskTarget(id),
};

const orderTarget = (projectId: string, tab: string, id: string): Target => ({ to: "/projects/$projectId/order", params: { projectId }, search: { tab, open: id } });
const clientTarget = (projectId: string, tab: string, id: string): Target => ({ to: "/projects/$projectId/client-billing", params: { projectId }, search: { tab, open: id } });

/** A project screen with the record's thread open over it. */
function onList(to: string, projectId: string, type: EntityType, id: string): Target {
  return { to, params: { projectId }, search: { thread: threadParam(type, id) } };
}

/** The screen of a record, or null when its type is not one the app opens. */
export function recordTarget(projectId: string, entityType: string, entityId: string): Target | null {
  if (entityType === APPROVAL_TASK_ENTITY) return { to: "/projects/$projectId/approvals/$requestId", params: { projectId, requestId: entityId } };
  // Statutory approvals open with their documents drawer (ADR 0046).
  if (entityType === STATUTORY_APPROVAL_ENTITY) return { to: "/projects/$projectId/statutory", params: { projectId }, search: { open: entityId } };
  if (entityType === STATUTORY_DOCUMENT_ENTITY) return { to: "/projects/$projectId/statutory", params: { projectId }, search: { document: entityId } };
  return isEntityType(entityType) ? OPENS[entityType](projectId, entityId) : null;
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
