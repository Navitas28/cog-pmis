import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AlarmClock, ListTodo, Plus } from "lucide-react";
import { useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { Page } from "@/components/Page";
import { Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, Segmented, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { isoDay } from "./hooks";
import { NewTaskModal, TaskDrawer, TaskRecordLink, TaskStatusBadge } from "./tasks-ui";
import type { Task } from "./types";

/** The task screen's filters, kept in the URL so a filtered list can be shared and a task linked to. */
export interface TasksSearch {
  scope?: "all";
  status?: "done";
  overdue?: true;
  project?: string;
  /** The task open in the drawer. */
  task?: string;
}

export function validateTasksSearch(s: Record<string, unknown>): TasksSearch {
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return {
    scope: s.scope === "all" ? "all" : undefined,
    status: s.status === "done" ? "done" : undefined,
    overdue: s.overdue === true || s.overdue === "true" ? true : undefined,
    project: str(s.project),
    task: str(s.task),
  };
}

const ALL_PROJECTS = "all";

/** Tasks on every record (domain model 17, ADR 0022): yours or everyone's you can see, open or done, overdue, by project. */
export function TasksPage() {
  const L = useLabels();
  const search = useSearch({ strict: false }) as TasksSearch;
  const navigate = useNavigate();
  const setSearch = (patch: Partial<TasksSearch>) => navigate({ to: "/tasks", search: { ...search, ...patch } as never, replace: true });
  const [creating, setCreating] = useState(false);

  const query = new URLSearchParams({ scope: search.scope ?? "mine", status: search.status ?? "open" });
  if (search.overdue) query.set("overdue", "true");
  if (search.project) query.set("projectId", search.project);
  const tasks = useQuery({ queryKey: ["tasks", "screen", query.toString()], queryFn: () => api.get<Task[]>(`/tasks?${query}`) });
  const mine = useQuery({ queryKey: ["tasks", "mine", "open"], queryFn: () => api.get<Task[]>("/tasks?scope=mine&status=open") });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });

  const myOpen = mine.data ?? [];
  const weekEnd = isoDay(7);
  const dueSoon = myOpen.filter((t) => !t.overdue && t.dueDate && t.dueDate <= weekEnd).length;
  const rows = tasks.data ?? [];

  return (
    <Page
      title={L("task", "many")}
      subtitle={`${L("task", "many")} on any record, made by hand, from a ${inSentence(L("comment"))}, by an ${inSentence(L("approval"))} or in a ${inSentence(L("period_review"))}.`}
      actions={
        <Button variant="primary" disabled={!projects.data?.length} onClick={() => setCreating(true)}>
          <Plus className="size-4" /> New {inSentence(L("task"))}
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <StatTile tone="lavender" label="Open, yours" value={mine.isLoading ? "-" : myOpen.length} sub={`${L("task", "many")} assigned to you`} />
        <StatTile
          tone="peach"
          label="Overdue, yours"
          value={mine.isLoading ? "-" : myOpen.filter((t) => t.overdue).length}
          valueTone={myOpen.some((t) => t.overdue) ? "bad" : undefined}
          sub="Past their due date"
        />
        <StatTile tone="blue" label="Due this week, yours" value={mine.isLoading ? "-" : dueSoon} sub="In the next 7 days" />
      </div>

      <Card>
        <CardHeader
          title={search.scope === "all" ? `All ${inSentence(L("task", "many"))}` : `My ${inSentence(L("task", "many"))}`}
          subtitle={search.scope === "all" ? `Every ${inSentence(L("task"))} you can see on your ${inSentence(L("project", "many"))}.` : "Assigned to you."}
        />
        <CardBody className="space-y-5 pt-3">
          <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Filters">
            <Segmented
              value={search.scope ?? "mine"}
              onChange={(v) => setSearch({ scope: v === "all" ? "all" : undefined })}
              options={[
                { value: "mine", label: "Mine" },
                { value: "all", label: "All" },
              ]}
            />
            <Segmented
              value={search.status ?? "open"}
              onChange={(v) => setSearch({ status: v === "done" ? "done" : undefined, overdue: v === "done" ? undefined : search.overdue })}
              options={[
                { value: "open", label: "Open" },
                { value: "done", label: "Done" },
              ]}
            />
            <button
              type="button"
              aria-pressed={!!search.overdue}
              disabled={search.status === "done"}
              onClick={() => setSearch({ overdue: search.overdue ? undefined : true })}
              className={cn(
                "inline-flex h-[2.625rem] items-center gap-2 rounded-xl border px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                search.overdue ? "border-red-200 bg-red-50 text-bad" : "border-line bg-white text-ink hover:bg-slate-50",
              )}
            >
              <AlarmClock className="size-4" /> Overdue only
            </button>
            <div className="w-72">
              <Dropdown
                ariaLabel={`Filter by ${inSentence(L("project"))}`}
                value={search.project ?? ALL_PROJECTS}
                onChange={(v) => setSearch({ project: v === ALL_PROJECTS ? undefined : v })}
                options={[{ value: ALL_PROJECTS, label: `All ${inSentence(L("project", "many"))}` }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.code }))]}
              />
            </div>
          </div>

          {tasks.isLoading ? (
            <PageLoading />
          ) : tasks.error ? (
            <ErrorNote error={tasks.error} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={ListTodo}
              title={`No ${inSentence(L("task", "many"))} here`}
              body={search.overdue ? `Nothing is overdue with these filters.` : `Nothing matches these filters. Make a ${inSentence(L("task"))} by hand, or from any ${inSentence(L("comment"))}.`}
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm" aria-label={L("task", "many")}>
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Title</th>
                    <th className="px-4 py-2.5 font-medium">About</th>
                    <th className="px-4 py-2.5 font-medium">{L("project")}</th>
                    <th className="px-4 py-2.5 font-medium">Assignee</th>
                    <th className="px-4 py-2.5 font-medium">Due</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} className="border-t border-line align-top hover:bg-slate-50/60">
                      <td className="max-w-[26rem] px-4 py-3">
                        <button type="button" onClick={() => setSearch({ task: t.id })} className="text-left font-medium text-brand-600 hover:underline">
                          {t.title}
                        </button>
                        {t.description && <p className="mt-0.5 line-clamp-1 text-[0.8125rem] text-muted">{t.description}</p>}
                      </td>
                      <td className="max-w-[18rem] px-4 py-3">
                        <TaskRecordLink task={t} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{t.projectCode ?? "-"}</td>
                      <td className="whitespace-nowrap px-4 py-3">{t.assigneeName ?? "-"}</td>
                      <td className={cn("tabular whitespace-nowrap px-4 py-3", t.overdue ? "font-medium text-bad" : "text-muted")}>{formatDate(t.dueDate)}</td>
                      <td className="px-4 py-3">
                        <TaskStatusBadge task={t} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length >= 500 && <p className="text-[0.8125rem] text-muted">Showing the first 500. Narrow the filters to see the rest.</p>}
        </CardBody>
      </Card>

      {search.task && <TaskDrawer taskId={search.task} onClose={() => setSearch({ task: undefined })} />}
      {creating && projects.data && (
        <NewTaskModal
          projects={projects.data}
          defaultProjectId={search.project}
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setCreating(false);
            setSearch({ task: t.id });
          }}
        />
      )}
    </Page>
  );
}
