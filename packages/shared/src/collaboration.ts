/**
 * Collaboration contracts (domain model 17, ADR 0022): comments with mentions, tasks on any record, notifications and
 * their channel preferences. Shared by the API and the web app.
 */
import { z } from "zod";
import type { ModuleKey } from "./access.js";

// ---------- Records people comment on and tasks link to ----------

/**
 * Records a comment or a task can be about, with the module whose view permission opens them (ADR 0019) and the label
 * key of their name. Commenting needs view on that module; so does being mentioned or given a task on the record.
 */
export const ENTITY_TYPES = {
  project: { module: "projects", labelKey: "project" },
  location: { module: "locations", labelKey: "location" },
  boq_item: { module: "boq", labelKey: "boq_item" },
  allocation: { module: "boq", labelKey: "allocation" },
  variation: { module: "variations", labelKey: "variation" },
  activity: { module: "schedule", labelKey: "activity" },
  measurement: { module: "measurements", labelKey: "measurement" },
  running_bill: { module: "bills", labelKey: "running_bill" },
  period: { module: "periods", labelKey: "period" },
  purchase_request: { module: "purchase_requests", labelKey: "purchase_request" },
  vendor_proposal: { module: "vendor_proposals", labelKey: "vendor_proposal" },
  vendor_order: { module: "vendor_orders", labelKey: "vendor_order" },
  vendor_invoice: { module: "vendor_invoices", labelKey: "vendor_invoice" },
  vendor_payment: { module: "vendor_payments", labelKey: "vendor_payment" },
  expense: { module: "expenses", labelKey: "expense" },
  client_proposal: { module: "client_proposals", labelKey: "client_proposal" },
  client_order: { module: "client_orders", labelKey: "client_order" },
  client_invoice: { module: "client_invoices", labelKey: "client_invoice" },
  snag: { module: "snags", labelKey: "snag" },
  design_file: { module: "design", labelKey: "design_file" },
  task: { module: "tasks", labelKey: "task" },
} as const satisfies Record<string, { module: ModuleKey; labelKey: string }>;
export type EntityType = keyof typeof ENTITY_TYPES;
export const ENTITY_TYPE_KEYS = Object.keys(ENTITY_TYPES) as [EntityType, ...EntityType[]];
export const isEntityType = (v: string): v is EntityType => v in ENTITY_TYPES;

// ---------- Comments ----------

export const commentInput = z.object({
  entityType: z.enum(ENTITY_TYPE_KEYS),
  entityId: z.string().uuid(),
  body: z.string().trim().min(1, "Write a comment").max(4000, "Keep a comment under 4000 characters"),
  /** People mentioned, by identity id. The body names them; the ids are what notifies them. */
  mentionIds: z
    .array(z.string().uuid())
    .max(20, "Mention at most 20 people in one comment")
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, "Mention each person once"),
});
export type CommentInput = z.infer<typeof commentInput>;

// ---------- Tasks ----------

/** cancelled: no longer needed, closed by the feature that owns the task (a superseded snag task); never set by hand. */
export const TASK_STATUSES = ["open", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** What a person can set a task to. */
export const TASK_HAND_STATUSES = ["open", "done"] as const;

/**
 * The feature that made a task and keeps it in step; it is locked against changes by hand (ADR 0022). approval: closes
 * with the decision. period: a recovery action, changed in the period review but closed by its owner. snag: follows its snag.
 * design: a review or rework task of a design file version, which follows the version.
 */
export const TASK_MANAGERS = ["approval", "period", "snag", "design"] as const;
export type TaskManager = (typeof TASK_MANAGERS)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const title = z.string().trim().min(3, "Give the task a title of at least 3 characters").max(200);
const description = z.string().trim().max(4000);

/** A task someone creates by hand, on a project or on one record of it. */
export const taskInput = z
  .object({
    projectId: z.string().uuid(),
    entityType: z.enum(ENTITY_TYPE_KEYS).optional(),
    entityId: z.string().uuid().optional(),
    title,
    description: description.optional(),
    /** Defaults to the caller. Anyone else needs edit on tasks. */
    assigneeId: z.string().uuid().optional(),
    dueDate: isoDate.optional(),
  })
  .refine((t) => !t.entityType === !t.entityId, { message: "Give both the record type and its id, or neither", path: ["entityId"] });
export type TaskInput = z.infer<typeof taskInput>;

/** Turning a comment into a task: everything is optional, the comment supplies the title, description and record. */
export const commentTaskInput = z.object({
  title: title.optional(),
  description: description.optional(),
  assigneeId: z.string().uuid().optional(),
  dueDate: isoDate.optional(),
});
export type CommentTaskInput = z.infer<typeof commentTaskInput>;

/** A change to a task: its status, or (for its creator or someone with edit on tasks) its details. */
export const taskUpdateInput = z
  .object({
    status: z.enum(TASK_HAND_STATUSES).optional(),
    title: title.optional(),
    description: description.nullable().optional(),
    assigneeId: z.string().uuid().optional(),
    dueDate: isoDate.nullable().optional(),
  })
  .refine((t) => Object.values(t).some((v) => v !== undefined), "Change at least one thing");
export type TaskUpdateInput = z.infer<typeof taskUpdateInput>;

// ---------- Notifications ----------

/** Why someone is notified. */
export const NOTIFICATION_KINDS = ["mention", "task_assigned", "task_reminder", "gst_lookup_done", "statutory_document_submitted", "statutory_document_reviewed", "statutory_approved"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Whether each kind goes by email when nobody chose otherwise. Statutory approval kinds stay in the app unless switched on. */
export const NOTIFICATION_EMAIL_DEFAULTS: Record<NotificationKind, boolean> = {
  mention: true,
  task_assigned: true,
  task_reminder: true,
  gst_lookup_done: true,
  statutory_document_submitted: false,
  statutory_document_reviewed: false,
  statutory_approved: false,
};

/**
 * Channels a notification goes out on besides the app. In-app notifications are kept as the record of what was sent,
 * with one exception: the notifications of a deleted statutory approval or document are deleted with it, so none
 * opens a link to nothing (ADR 0046). WhatsApp is not built yet (docs/shortcuts.md).
 */
export const NOTIFICATION_CHANNELS = ["email"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * Per kind, whether it also goes by email. The tenant (or project) setting `notificationEmail` has this shape. A kind
 * missing from a stored setting (one saved before the kind existed) takes its default.
 */
export const notificationEmailSetting = z.object(
  Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, z.boolean().default(NOTIFICATION_EMAIL_DEFAULTS[k])])) as Record<NotificationKind, z.ZodDefault<z.ZodBoolean>>,
);
export type NotificationEmailSetting = z.infer<typeof notificationEmailSetting>;

/** A person's own choices, each overriding the setting for that kind; a kind left out follows the setting. */
export const notificationPreferences = z
  .object({ email: z.partialRecord(z.enum(NOTIFICATION_KINDS), z.boolean()).default({}) })
  .strict();
export type NotificationPreferences = z.infer<typeof notificationPreferences>;

/** Whether a notification of `kind` goes by email: the person's choice, else the project's or tenant's setting. */
export function emailsFor(kind: NotificationKind, setting: NotificationEmailSetting, own: NotificationPreferences | null | undefined): boolean {
  return own?.email?.[kind] ?? setting[kind];
}
