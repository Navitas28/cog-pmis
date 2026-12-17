import { useMutation } from "@tanstack/react-query";
import { ENTITY_TYPES, type EntityType } from "@pmis/shared";
import { ListPlus, MessagesSquare, Send } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/overlay";
import { Button, ErrorNote, Spinner } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { useCollaborationRefresh, useCommentThread, usePeople } from "./hooks";
import { Initials, MentionInput, MentionText, mentionedIds } from "./mentions";
import { taskTarget } from "./records";
import { MakeTaskModal, TargetLink } from "./tasks-ui";
import type { CommentView, Person } from "./types";

/**
 * The comment thread of one record (domain model 17, ADR 0022): comments oldest first with their mentions as chips,
 * a box to write one that mentions people with "@", and per comment the task made from it or a way to make one.
 * Shows only to roles that can open the record; the API checks the same.
 */
export function CommentsPanel({
  projectId,
  entityType,
  entityId,
  allowTasks = true,
  heading = true,
  className,
}: {
  projectId: string;
  entityType: EntityType;
  entityId: string;
  allowTasks?: boolean;
  /** False where the surrounding card already titles the thread. */
  heading?: boolean;
  className?: string;
}) {
  const L = useLabels();
  const { can } = useAccess();
  const toast = useToast();
  const refresh = useCollaborationRefresh();
  const canView = can(ENTITY_TYPES[entityType].module, "view");
  const canMakeTask = allowTasks && can("tasks", "view");
  const thread = useCommentThread(projectId, entityType, entityId, canView);
  const people = usePeople(projectId, entityType, canView);
  const [body, setBody] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const [making, setMaking] = useState<CommentView | null>(null);

  const post = useMutation({
    mutationFn: () => api.post<CommentView>(`/projects/${projectId}/comments`, { entityType, entityId, body: body.trim(), mentionIds: mentionedIds(body, picked) }),
    onSuccess: () => {
      setBody("");
      setPicked([]);
      // Not awaited: the box stays read-only while the post is pending, and the next comment can be typed at once.
      void refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const send = () => body.trim() && !post.isPending && post.mutate();

  if (!canView) return null;
  const comments = thread.data ?? [];
  return (
    <section aria-label={L("comment", "many")} className={cn("space-y-4", className)}>
      {heading && (
        <div className="flex items-center gap-2">
          <MessagesSquare className="size-5 text-brand-600" strokeWidth={1.75} />
          <h3 className="text-[0.9375rem] font-semibold text-ink">{L("comment", "many")}</h3>
          {comments.length > 0 && <span className="rounded-full bg-slate-100 px-2 text-[0.8125rem] font-medium text-slate-700">{comments.length}</span>}
        </div>
      )}

      {thread.isLoading ? (
        <Spinner />
      ) : thread.error ? (
        <ErrorNote error={thread.error} />
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted">No {inSentence(L("comment", "many"))} yet. Ask a question or mention someone with @.</p>
      ) : (
        <ol className="space-y-4">
          {comments.map((c) => (
            <li key={c.id} className="flex gap-3" aria-label={`${L("comment")} by ${c.author.name}`}>
              <Initials name={c.author.name} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-semibold text-ink">{c.author.name}</span>
                  <time dateTime={c.createdAt} title={formatDateTime(c.createdAt)} className="text-[0.8125rem] text-muted">
                    {formatTimeAgo(c.createdAt)}
                  </time>
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink">
                  <MentionText body={c.body} mentions={c.mentions} />
                </p>
                {c.task ? (
                  <TargetLink
                    target={taskTarget(c.task.id)}
                    aria-label={`${L("task")} from this ${inSentence(L("comment"))}: ${c.task.status}`}
                    className={cn(
                      "mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.8125rem] font-medium hover:underline",
                      c.task.status === "done"
                        ? "border-green-200 bg-green-50 text-green-700"
                        : c.task.status === "cancelled"
                          ? "border-line bg-slate-100 text-slate-700"
                          : "border-brand-200 bg-brand-50 text-brand-700",
                    )}
                  >
                    <ListPlus className="size-3.5" />
                    {L("task")} {c.task.status}
                    {c.task.assigneeName && <span className="font-normal">· {c.task.assigneeName}</span>}
                  </TargetLink>
                ) : (
                  canMakeTask && (
                    <button
                      type="button"
                      onClick={() => setMaking(c)}
                      className="-ml-2 mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.8125rem] font-medium text-brand-600 hover:bg-brand-50"
                    >
                      <ListPlus className="size-3.5" /> Make {inSentence(L("task"))}
                    </button>
                  )
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <MentionInput
          value={body}
          onChange={setBody}
          people={people.data ?? []}
          onPick={(p) => setPicked((all) => (all.some((x) => x.id === p.id) ? all : [...all, p]))}
          onSubmit={send}
          busy={post.isPending}
          ariaLabel={`Write a ${inSentence(L("comment"))}`}
          placeholder={`Write a ${inSentence(L("comment"))}. Type @ to mention someone.`}
        />
        <div className="flex items-center justify-between gap-3">
          <p className="text-[0.8125rem] text-muted">People you mention are notified.</p>
          <Button type="submit" variant="primary" size="sm" loading={post.isPending} disabled={!body.trim()}>
            <Send className="size-3.5" /> {`Post ${inSentence(L("comment"))}`}
          </Button>
        </div>
      </form>

      {making && <MakeTaskModal comment={making} onClose={() => setMaking(null)} />}
    </section>
  );
}
