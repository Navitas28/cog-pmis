import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { APPROVAL_TASK_ENTITY, type EntityType } from "@pmis/shared";
import { ArrowUpRight, Check, MessageSquareText, RotateCcw } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Drawer, Modal, useToast } from "@/components/overlay";
import { Badge, Button, ErrorNote, Field, Input, PageLoading, Select } from "@/components/ui";
import { textareaClass } from "@/features/approvals/approval-ui";
import { useAccess, useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { CommentsPanel } from "./CommentsPanel";
import { isoDay, useCollaborationRefresh, usePeople } from "./hooks";
import { type Target, taskRecordTarget } from "./records";
import type { CommentView, Task } from "./types";

/** Open, overdue, done or cancelled. */
export function TaskStatusBadge({ task }: { task: Pick<Task, "status" | "overdue"> }) {
  if (task.status === "done") return <Badge tone="ok">Done</Badge>;
  if (task.status === "cancelled") return <Badge>Cancelled</Badge>;
  return task.overdue ? <Badge tone="bad">Overdue</Badge> : <Badge tone="brand">Open</Badge>;
}

/** A link to wherever `target` points. */
export function TargetLink({ target, className, children, ...rest }: { target: Target; className?: string; children: ReactNode; "aria-label"?: string; onClick?: () => void }) {
  return (
    <Link to={target.to} params={target.params as never} search={target.search as never} className={className} {...rest}>
      {children}
    </Link>
  );
}

/** "BOQ item 2.4 RCC M25 slabs and beams", linked to the record; "BOQ item deleted" when it is gone, or "-" for a task about no record. */
export function TaskRecordLink({ task, className }: { task: Task; className?: string }) {
  const L = useLabels();
  const target = taskRecordTarget(task);
  const label = task.entityType === APPROVAL_TASK_ENTITY ? L("approval") : task.entityLabelKey ? L(task.entityLabelKey) : "";
  if (task.entityGone) return <span className={cn("text-muted", className)}>{label ? `${label} deleted` : "Deleted"}</span>;
  if (!target || !task.entityName) return <span className="text-muted">-</span>;
  return (
    <TargetLink target={target} className={cn("text-brand-600 hover:underline", className)}>
      <span className="text-muted">{label}</span> {task.entityName}
    </TargetLink>
  );
}

/** Who may change what on a task (ADR 0022): the creator or edit on tasks changes details, the assignee or edit on tasks closes it. */
export function useTaskRights(task: Task | undefined) {
  const { data: me } = useMe();
  const { can } = useAccess();
  const myId = me?.identity?.id;
  const editAny = can("tasks", "edit");
  const approval = task?.managedBy === "approval";
  const recovery = task?.managedBy === "period";
  const snag = task?.managedBy === "snag";
  const design = task?.managedBy === "design";
  // A cancelled task is no longer needed and stays on record as it is.
  const cancelled = task?.status === "cancelled";
  return {
    myId,
    /** May give tasks to other people. */
    assignOthers: editAny,
    details: !!task && !cancelled && !task.managedBy && (editAny || task.createdById === myId),
    // A recovery action is still closed by its owner; only its details change in the period review.
    status: !!task && !cancelled && !approval && !snag && !design && (editAny || task.assigneeId === myId),
    approval,
    recovery,
    snag,
    design,
  };
}

/** The first line of a comment as a task title, without the people it starts by mentioning: "@Ravi Kumar please check" reads "Please check". */
function titleFrom(comment: CommentView) {
  let line =
    comment.body
      .split("\n")
      .find((l) => l.trim())
      ?.trim() ?? "";
  for (let again = true; again;) {
    again = false;
    for (const m of comment.mentions) {
      if (line.startsWith(`@${m.name}`)) {
        line = line.slice(m.name.length + 1).replace(/^[\s,:;-]+/, "");
        again = true;
      }
    }
  }
  line = line.charAt(0).toUpperCase() + line.slice(1);
  return line.length > 120 ? `${line.slice(0, 117).trimEnd()}...` : line;
}

/** Turns a comment into a task about the same record: title, assignee and due date prefilled. */
export function MakeTaskModal({ comment, onClose }: { comment: CommentView; onClose: () => void }) {
  const L = useLabels();
  const toast = useToast();
  const refresh = useCollaborationRefresh();
  const rights = useTaskRights(undefined);
  const people = usePeople(comment.projectId, comment.entityType, rights.assignOthers);
  const mentioned = comment.mentions.find((m) => m.id !== comment.author.id)?.id;
  const [title, setTitle] = useState(titleFrom(comment));
  const [assigneeId, setAssigneeId] = useState(rights.assignOthers && mentioned ? mentioned : (rights.myId ?? ""));
  const [dueDate, setDueDate] = useState(isoDay(7));
  const save = useMutation({
    mutationFn: () => api.post<Task>(`/projects/${comment.projectId}/comments/${comment.id}/task`, { title: title.trim(), assigneeId: assigneeId || undefined, dueDate: dueDate || undefined }),
    onSuccess: async (t) => {
      toast("ok", `${L("task")} created for ${t.assigneeName ?? "you"}`);
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Make a ${inSentence(L("task"))}`}
      subtitle={`From ${comment.author.name}'s ${inSentence(L("comment"))}. The ${inSentence(L("task"))} links back to it.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="make-task" loading={save.isPending} disabled={title.trim().length < 3}>
            Create {inSentence(L("task"))}
          </Button>
        </>
      }
    >
      <form id="make-task" className="space-y-5" onSubmit={submit}>
        <Field label="Title">
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </Field>
        <AssigneeField
          value={assigneeId}
          onChange={setAssigneeId}
          people={people.data}
          canAssignOthers={rights.assignOthers}
          hint={rights.assignOthers ? undefined : `Your role gives ${inSentence(L("task", "many"))} only to yourself`}
        />
        <Field label="Due date">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

/** Picks the assignee: anyone who can open the record for roles that give tasks to others, else only yourself. */
function AssigneeField({
  value,
  onChange,
  people,
  canAssignOthers,
  hint,
}: {
  value: string;
  onChange: (v: string) => void;
  people: { id: string; name: string }[] | undefined;
  canAssignOthers: boolean;
  hint?: string;
}) {
  const { data: me } = useMe();
  const myId = me?.identity?.id ?? "";
  const options = canAssignOthers && people ? people : [{ id: myId, name: me?.identity?.name ?? "" }];
  // A current assignee who is no longer on the list still shows.
  // Until one is chosen, the assignee is the caller, as the API defaults it.
  const current = value || myId;
  const known = options.some((p) => p.id === current);
  return (
    <Field label="Assignee" hint={hint}>
      <Select value={current} onChange={(e) => onChange(e.target.value)} disabled={!canAssignOthers}>
        {!known && current && <option value={current}>Current assignee</option>}
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.id === myId ? `${p.name} (you)` : p.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** A task made by hand on a project, for yourself or (with edit on tasks) someone else. */
export function NewTaskModal({
  projects,
  defaultProjectId,
  entityType,
  entityId,
  onClose,
  onCreated,
}: {
  projects: ProjectSummary[];
  defaultProjectId?: string;
  /** The record the task is about (a location from the 3D view), so it shows in that record's task count. */
  entityType?: EntityType;
  entityId?: string;
  onClose: () => void;
  onCreated: (t: Task) => void;
}) {
  const L = useLabels();
  const toast = useToast();
  const refresh = useCollaborationRefresh();
  const rights = useTaskRights(undefined);
  const [projectId, setProjectId] = useState(defaultProjectId ?? projects[0]?.id ?? "");
  const people = usePeople(projectId, "task", rights.assignOthers);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState(rights.myId ?? "");
  const [dueDate, setDueDate] = useState(isoDay(7));
  const save = useMutation({
    mutationFn: () => api.post<Task>("/tasks", { projectId, ...(entityType && entityId ? { entityType, entityId } : {}), title: title.trim(), description: description.trim() || undefined, assigneeId: assigneeId || undefined, dueDate: dueDate || undefined }),
    onSuccess: async (t) => {
      toast("ok", `${L("task")} created`);
      await refresh();
      onCreated(t);
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`New ${inSentence(L("task"))}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="new-task" loading={save.isPending} disabled={!projectId || title.trim().length < 3}>
            Create {inSentence(L("task"))}
          </Button>
        </>
      }
    >
      <form
        id="new-task"
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={L("project")}>
          <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title">
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="What needs doing" />
        </Field>
        <Field label="Description" hint="Optional">
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={4000} className={textareaClass} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <AssigneeField value={assigneeId} onChange={setAssigneeId} people={people.data} canAssignOthers={rights.assignOthers} />
          <Field label="Due date">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

/** One task: its status, details for those who may change them, the record it is about, and its comments. */
export function TaskDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const L = useLabels();
  const task = useQuery({ queryKey: ["task", taskId], queryFn: () => api.get<Task>(`/tasks/${taskId}`) });
  const t = task.data;
  return (
    <Drawer open onClose={onClose} title={t?.title ?? L("task")} subtitle={t ? [t.projectCode, t.projectName].filter(Boolean).join(" ") : undefined}>
      {task.isLoading ? <PageLoading /> : task.error ? <ErrorNote error={task.error} /> : <TaskDetail key={t!.id} task={t!} />}
    </Drawer>
  );
}

function TaskDetail({ task }: { task: Task }) {
  const L = useLabels();
  const toast = useToast();
  const refresh = useCollaborationRefresh();
  const rights = useTaskRights(task);
  const people = usePeople(task.projectId, task.entityType && task.entityType !== APPROVAL_TASK_ENTITY ? task.entityType : "task", rights.details && rights.assignOthers);
  const [title, setTitle] = useState(task.title);
  const [assigneeId, setAssigneeId] = useState(task.assigneeId ?? "");
  const [dueDate, setDueDate] = useState(task.dueDate ?? "");
  const [description, setDescription] = useState(task.description ?? "");
  const dirty = title.trim() !== task.title || assigneeId !== (task.assigneeId ?? "") || dueDate !== (task.dueDate ?? "") || description.trim() !== (task.description ?? "");

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch<Task>(`/tasks/${task.id}`, body),
    onSuccess: async (_t, body) => {
      toast("ok", body.status === "done" ? "Marked done" : body.status === "open" ? "Opened again" : `${L("task")} saved`);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const save = () => {
    const body: Record<string, unknown> = {};
    if (title.trim() !== task.title) body.title = title.trim();
    if (assigneeId !== (task.assigneeId ?? "") && assigneeId) body.assigneeId = assigneeId;
    if (dueDate !== (task.dueDate ?? "")) body.dueDate = dueDate || null;
    if (description.trim() !== (task.description ?? "")) body.description = description.trim() || null;
    patch.mutate(body);
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center gap-3">
        <TaskStatusBadge task={task} />
        <span className="text-sm text-muted">{task.dueDate ? `Due ${formatDate(task.dueDate)}` : "No due date"}</span>
        <div className="ml-auto flex gap-2">
          {rights.status &&
            (task.status === "open" ? (
              <Button variant="primary" size="sm" loading={patch.isPending && patch.variables?.status === "done"} onClick={() => patch.mutate({ status: "done" })}>
                <Check className="size-4" /> Mark done
              </Button>
            ) : (
              <Button size="sm" loading={patch.isPending && patch.variables?.status === "open"} onClick={() => patch.mutate({ status: "open" })}>
                <RotateCcw className="size-4" /> Open again
              </Button>
            ))}
        </div>
      </div>

      {rights.approval && task.projectId && task.entityId && (
        <Note>
          This {inSentence(L("task"))} closes with your decision.{" "}
          <Link to="/projects/$projectId/approvals/$requestId" params={{ projectId: task.projectId, requestId: task.entityId }} className="font-medium text-brand-600 hover:underline">
            Review
          </Link>
        </Note>
      )}
      {task.status === "cancelled" && (
        <Note>
          This {inSentence(L("task"))} was cancelled: it is no longer needed.
        </Note>
      )}
      {rights.snag && task.status !== "cancelled" && task.projectId && task.entityId && (
        <Note>
          This {inSentence(L("task"))} closes when the {inSentence(L("snag"))} is dealt with.{" "}
          <Link to="/projects/$projectId/snags/$snagId" params={{ projectId: task.projectId, snagId: task.entityId }} className="font-medium text-brand-600 hover:underline">
            Open
          </Link>
        </Note>
      )}
      {rights.design && task.status !== "cancelled" && task.projectId && task.entityId && (
        <Note>
          This {inSentence(L("task"))} closes when the version is dealt with.{" "}
          <Link to="/projects/$projectId/design/$fileId" params={{ projectId: task.projectId, fileId: task.entityId }} className="font-medium text-brand-600 hover:underline">
            Open
          </Link>
        </Note>
      )}
      {rights.recovery && task.projectId && (
        <Note>
          A {inSentence(L("recovery_action"))}: its details change in the{" "}
          <Link to="/projects/$projectId/periods" params={{ projectId: task.projectId }} className="font-medium text-brand-600 hover:underline">
            {inSentence(L("period_review"))}
          </Link>
          .
        </Note>
      )}

      {rights.details ? (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="Title">
            <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <AssigneeField value={assigneeId} onChange={setAssigneeId} people={people.data} canAssignOthers={rights.assignOthers} />
            <Field label="Due date">
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Description">
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={4000} className={textareaClass} />
          </Field>
          {dirty && (
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setTitle(task.title);
                  setAssigneeId(task.assigneeId ?? "");
                  setDueDate(task.dueDate ?? "");
                  setDescription(task.description ?? "");
                }}
              >
                Discard
              </Button>
              <Button type="submit" variant="primary" loading={patch.isPending && !patch.variables?.status} disabled={title.trim().length < 3}>
                Save changes
              </Button>
            </div>
          )}
        </form>
      ) : (
        <dl className="grid grid-cols-2 gap-x-8 gap-y-4 text-sm">
          <Detail label="Assignee" value={task.assigneeName ?? "-"} />
          <Detail label="Due date" value={formatDate(task.dueDate)} />
          {task.description && (
            <div className="col-span-2">
              <Detail label="Description" value={<span className="whitespace-pre-wrap">{task.description}</span>} />
            </div>
          )}
        </dl>
      )}

      <dl className="grid grid-cols-2 gap-x-8 gap-y-4 rounded-xl bg-tile-lavender px-5 py-4 text-sm">
        <div className="col-span-2">
          <Detail
            label="About"
            value={
              <span className="inline-flex items-center gap-1">
                <TaskRecordLink task={task} />
                {taskRecordTarget(task) && !task.entityGone && <ArrowUpRight className="size-3.5 text-brand-600" />}
              </span>
            }
          />
        </div>
        <Detail label="Created" value={`${formatDate(task.createdAt)}${task.createdByName ? `, ${task.createdByName}` : ""}`} title={formatDateTime(task.createdAt)} />
        {task.closedAt ? (
          <Detail label="Done" value={`${formatDate(task.closedAt)}${task.closedByName ? `, ${task.closedByName}` : ""}`} title={formatDateTime(task.closedAt)} />
        ) : (
          <Detail label="Last reminder" value={task.lastRemindedAt ? formatDate(task.lastRemindedAt) : "None yet"} />
        )}
        {task.sourceCommentId && (
          <p className="col-span-2 flex items-center gap-1.5 text-[0.8125rem] text-muted">
            <MessageSquareText className="size-4" /> Made from a {inSentence(L("comment"))} on the record.
          </p>
        )}
      </dl>

      {task.projectId && <CommentsPanel projectId={task.projectId} entityType="task" entityId={task.id} allowTasks={false} />}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-ink">{children}</p>;
}

function Detail({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return (
    <div title={title}>
      <dt className="text-[0.8125rem] text-muted">{label}</dt>
      <dd className="mt-0.5 text-ink">{value}</dd>
    </div>
  );
}
