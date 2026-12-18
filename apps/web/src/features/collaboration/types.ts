/** What the collaboration API returns (ADR 0022): comments, tasks and notifications. */
import type { EntityType, NotificationKind, TaskManager, TaskStatus } from "@pmis/shared";

export interface CommentView {
  id: string;
  projectId: string;
  entityType: EntityType;
  entityId: string;
  body: string;
  author: { id: string; name: string };
  mentions: { id: string; name: string }[];
  /** The task made from this comment, if any. */
  task: { id: string; status: TaskStatus; assigneeName: string | null } | null;
  createdAt: string;
}

/** Someone who can be mentioned on, or given a task about, records of a type in a project. */
export interface Person {
  id: string;
  name: string;
  role: string;
  roleName: string | null;
}

/** The record a thread is about. */
export interface RecordRef {
  entityType: EntityType;
  entityId: string;
  projectId: string;
  name: string;
  labelKey: string;
}

export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  overdue: boolean;
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  /** A key of ENTITY_TYPES, or `approval_request` for an approver's task. */
  entityType: string | null;
  entityId: string | null;
  /** Set on a recovery action of a period review. */
  periodId: string | null;
  description: string | null;
  entityLabelKey: string | null;
  entityName: string | null;
  /** The record it is about was deleted: there is nothing to open. */
  entityGone: boolean;
  sourceCommentId: string | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  closedAt: string | null;
  closedById: string | null;
  closedByName: string | null;
  lastRemindedAt: string | null;
  /** The feature that made the task and keeps it in step (approval, period, snag), so it never changes by hand; null when a person made it. */
  managedBy: TaskManager | null;
}

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  projectId: string | null;
  projectName: string | null;
  entityType: string | null;
  entityId: string | null;
  taskId: string | null;
  commentId: string | null;
  actor: { id: string; name: string } | null;
  read: boolean;
  readAt: string | null;
  emailStatus: "none" | "pending" | "sent";
  createdAt: string;
}

export interface NotificationPage {
  items: NotificationView[];
  unreadCount: number;
  next: string | null;
}

export interface NotificationPreferencesView {
  own: { email: Partial<Record<NotificationKind, boolean>> };
  tenantDefault: Record<NotificationKind, boolean>;
}
