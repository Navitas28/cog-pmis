import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { APPROVAL_TASK_ENTITY } from "@pmis/shared";
import { Link } from "@tanstack/react-router";
import { CalendarClock, Check, ChevronRight, ClipboardList, Stamp } from "lucide-react";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { TaskRow } from "@/lib/types";

/**
 * The caller's open tasks (domain model 19): on the portfolio across their projects, on a project overview that
 * project's only. Approval tasks open the approval; other tasks can be marked done. With `withoutApprovals`, approval
 * tasks are left out because the approvals widget on the same screen lists them.
 */
export function MyTasksCard({ projectId, withoutApprovals = false }: { projectId?: string; withoutApprovals?: boolean }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const tasks = useQuery({
    queryKey: ["tasks", "mine", "open", projectId ?? "all"],
    queryFn: () => api.get<TaskRow[]>(`/tasks?scope=mine&status=open${projectId ? `&projectId=${projectId}` : ""}`),
  });
  const done = useMutation({
    mutationFn: (id: string) => api.patch(`/tasks/${id}`, { status: "done" }),
    onSuccess: async () => {
      toast("ok", "Marked done");
      await Promise.all(["tasks", "portfolio", "period", "project-home"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
    onError: (e) => toast("error", e.message),
  });
  const rows = (tasks.data ?? []).filter((t) => !withoutApprovals || t.entityType !== APPROVAL_TASK_ENTITY);
  const overdue = rows.filter((t) => t.overdue).length;
  const subtitle = withoutApprovals
    ? `Open ${inSentence(L("recovery_action", "many"))} and other work assigned to you`
    : `${L("approval", "many")} waiting for you, open ${inSentence(L("recovery_action", "many"))} and other work assigned to you`;
  return (
    <Card>
      <CardHeader title={`My ${inSentence(L("task", "many"))}`} subtitle={projectId && rows.length ? `${rows.length} open on this ${inSentence(L("project"))}${overdue ? `, ${overdue} overdue` : ""}` : subtitle} />
      <CardBody className="pt-1">
        {tasks.isLoading ? (
          <PageLoading />
        ) : tasks.error ? (
          <ErrorNote error={tasks.error} />
        ) : !rows.length ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted">
            <ClipboardList className="size-4" /> Nothing assigned to you.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((t) =>
              t.entityType === APPROVAL_TASK_ENTITY && t.projectId && t.entityId ? (
                <li key={t.id} className="flex items-start gap-3 py-3" aria-label={t.title}>
                  <Stamp className="mt-0.5 size-4 shrink-0 text-brand-600" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t.title}</p>
                    <p className="text-[0.8125rem] text-muted">{projectId ? "Waiting for your decision" : `${t.projectName} · waiting for your decision`}</p>
                  </div>
                  <Link
                    to="/projects/$projectId/approvals/$requestId"
                    params={{ projectId: t.projectId, requestId: t.entityId }}
                    aria-label={`Review: ${t.title}`}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-line bg-white px-3 text-[0.8125rem] font-medium text-brand-600 hover:border-brand-200 hover:bg-brand-50"
                  >
                    Review <ChevronRight className="size-4" />
                  </Link>
                </li>
              ) : (
                <li key={t.id} className="flex items-start gap-3 py-3" aria-label={t.title}>
                  <CalendarClock className={cn("mt-0.5 size-4 shrink-0", t.overdue ? "text-bad" : "text-muted")} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t.title}</p>
                    <p className="text-[0.8125rem] text-muted">
                      {projectId ? "Due" : `${t.projectName} · due`} {formatDate(t.dueDate)} {t.overdue && <Badge tone="bad">Overdue</Badge>}
                    </p>
                  </div>
                  {t.managedBy === "snag" && t.projectId && t.entityId ? (
                    <Link
                      to="/projects/$projectId/snags/$snagId"
                      params={{ projectId: t.projectId, snagId: t.entityId }}
                      aria-label={`Open: ${t.title}`}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-brand-600 hover:bg-brand-50"
                    >
                      <ChevronRight className="size-4" />
                    </Link>
                  ) : t.managedBy === "design" && t.projectId && t.entityId ? (
                    <Link
                      to="/projects/$projectId/design/$fileId"
                      params={{ projectId: t.projectId, fileId: t.entityId }}
                      aria-label={`Open: ${t.title}`}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-brand-600 hover:bg-brand-50"
                    >
                      <ChevronRight className="size-4" />
                    </Link>
                  ) : (
                    <Button size="sm" variant="ghost" title="Mark done" aria-label={`Mark done: ${t.title}`} onClick={() => done.mutate(t.id)}>
                      <Check className="size-4" />
                    </Button>
                  )}
                </li>
              ),
            )}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
