import type { ImportBatchView, ProjectImportPreview, ProjectImportView, RoleOverridesInput } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, FileText, Loader2, RotateCcw, ServerOff, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Page } from "@/components/Page";
import { useToast, useToastClearance } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader, ErrorNote, PageLoading, StatTile } from "@/components/ui";
import { api, invalidateGaps } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, LabelScope, useLabels } from "@/lib/labels";
import { issueGroups, wizardStage } from "./outline";
import { PreviewStep } from "./PreviewStep";
import { RolesStep } from "./RolesStep";
import { convertFailedWords, converterDownTitle, retryLine, stepLabel } from "./words";

type Tab = "roles" | "preview";

export const projectImportKey = (id: string) => ["project-import", id] as const;

/**
 * The wizard of a project import (ADR 0026, domain model 20.5), after the file is uploaded on the New project page:
 * follows the conversion, asks for the project of a file of several, lets the person set outline roles and check the
 * preview, then follows the commit and lands on the new project's home, where the setup widget lists what to fill in.
 */
export function ProjectImportPage() {
  const { importId } = useParams({ strict: false }) as { importId: string };
  const view = useQuery({
    queryKey: projectImportKey(importId),
    queryFn: () => api.get<ProjectImportView>(`/project-imports/${importId}`),
    refetchInterval: (q) => {
      const s = q.state.data && wizardStage(q.state.data);
      return s === "converting" || s === "committing" ? 1500 : false;
    },
  });
  if (view.isLoading) return <PageLoading />;
  if (view.error) {
    return (
      <Page title="New project from a schedule file">
        <ErrorNote error={view.error} />
      </Page>
    );
  }
  return (
    <LabelScope vertical={view.data!.project.vertical}>
      <Wizard view={view.data!} />
    </LabelScope>
  );
}

function Wizard({ view }: { view: ProjectImportView }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const stage = wizardStage(view);
  const [tab, setTab] = useState<Tab>("roles");
  const readOnly = !view.mine;
  const key = projectImportKey(view.id);
  const sawCommit = useRef(stage === "committing");
  const P = L("project");
  // Messages sit above the footer with the create button, never over it.
  const footer = useToastClearance<HTMLDivElement>();

  const pick = useMutation({
    mutationFn: (projectKey: string) => api.put<ProjectImportView>(`/project-imports/${view.id}/project`, { projectKey }),
    onSuccess: (v) => qc.setQueryData(key, v),
    onError: (e) => toast("error", e.message),
  });
  // Each choice is saved in turn: a choice made while the one before is on its way builds on it and is sent once that
  // one is answered, so the server always ends with the latest choice (sent together, a slow first request could reach
  // it last and undo the second). Only the answer to the latest choice is shown.
  const latestRoles = useRef<RoleOverridesInput | null>(null);
  const rolesQueue = useRef<Promise<unknown>>(Promise.resolve());
  const roles = useMutation({
    mutationFn: (r: RoleOverridesInput) => {
      const sent = rolesQueue.current.catch(() => undefined).then(() => api.put<ProjectImportView>(`/project-imports/${view.id}/roles`, r));
      rolesQueue.current = sent;
      return sent;
    },
    onMutate: (r) => {
      latestRoles.current = r;
    },
    onSuccess: (v, r) => {
      if (r === latestRoles.current) {
        latestRoles.current = null;
        qc.setQueryData(key, v);
      }
    },
    onError: (e) => {
      latestRoles.current = null;
      toast("error", e.message);
    },
  });
  const commit = useMutation({
    mutationFn: () => api.post<ProjectImportView>(`/project-imports/${view.id}/commit`),
    onSuccess: (v) => {
      sawCommit.current = true;
      qc.setQueryData(key, v);
    },
    onError: (e) => toast("error", e.message),
  });

  // Land on the new project's home once the commit this screen started is done.
  useEffect(() => {
    if (stage !== "committed" || !sawCommit.current || !view.projectId) return;
    sawCommit.current = false;
    toast("ok", `${P} created from ${view.fileName}. The setup list on its home shows what to fill in next.`);
    void Promise.all([qc.invalidateQueries({ queryKey: ["projects"] }), qc.invalidateQueries({ queryKey: ["project-imports"] }), invalidateGaps(qc)]);
    void navigate({ to: "/projects/$projectId", params: { projectId: view.projectId } });
  }, [stage, view.projectId, view.fileName, P, qc, navigate, toast]);

  const steps = [
    { key: "file", label: "File" },
    ...(view.fileProjects.length > 1 ? [{ key: "pick", label: `Choose ${inSentence(L("schedule"))}` }] : []),
    { key: "roles", label: "Outline roles" },
    { key: "preview", label: "Preview" },
    { key: "create", label: `Create ${inSentence(P)}` },
  ];
  const current: string = stage === "converting" || stage === "convert_failed" ? "file" : stage === "pick" ? "pick" : stage === "review" || stage === "commit_failed" ? tab : "create";
  const reviewing = stage === "review" || stage === "commit_failed";

  return (
    <Page
      title={`New ${inSentence(P)} from a schedule file`}
      subtitle={
        <span className="flex items-center gap-2">
          <FileText className="size-4 text-brand-600" />
          {view.fileName}
          <span className="text-slate-300">|</span>
          {view.project.code}: {view.project.name}
        </span>
      }
      actions={
        <Link to="/projects/new" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
          <ArrowLeft className="size-4" /> New {inSentence(P)}
        </Link>
      }
      wide
    >
      <Stepper steps={steps} current={current} onStep={reviewing ? (s) => (s === "roles" || s === "preview") && setTab(s) : undefined} />

      {readOnly && reviewing && (
        <div role="note" className="rounded-xl border border-line bg-slate-50 px-5 py-4 text-sm text-muted">
          {view.createdBy.name} started this import; only they can change it and create the {inSentence(P)}.
        </div>
      )}

      {stage === "converting" && <Converting view={view} />}
      {stage === "convert_failed" && <ConvertFailed view={view} />}
      {stage === "pick" && <PickProject view={view} onPick={(k) => pick.mutate(k)} picking={pick.isPending ? pick.variables : null} readOnly={readOnly} />}
      {stage === "commit_failed" && view.preview && <CommitFailed view={view} />}
      {reviewing && view.preview && (
        <>
          <Totals preview={view.preview} updating={roles.isPending} />
          {tab === "roles" ? <RolesStep preview={view.preview} roles={roles.isPending && roles.variables ? roles.variables : view.roles} onChange={(r) => roles.mutate(r)} readOnly={readOnly} /> : <PreviewStep preview={view.preview} />}
          <div ref={footer} className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white/95 px-6 py-4 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] backdrop-blur">
            <p className="text-sm text-muted">Nothing is created until you create the {inSentence(P)}.</p>
            <div className="flex gap-3">
              {tab === "preview" ? (
                <>
                  {/* Keys keep the buttons apart: reusing the primary "Preview" button would fade its violet into this one. */}
                  <Button key="back" onClick={() => setTab("roles")}>
                    <ArrowLeft className="size-4" /> Outline roles
                  </Button>
                  <Button key="create" variant="primary" disabled={readOnly || roles.isPending} loading={commit.isPending} onClick={() => commit.mutate()}>
                    {stage === "commit_failed" ? <RotateCcw className="size-4" /> : <Check className="size-4" />}
                    {stage === "commit_failed" ? "Try again" : `Create ${inSentence(P)}`}
                  </Button>
                </>
              ) : (
                <Button key="preview" variant="primary" onClick={() => setTab("preview")}>
                  Preview <ArrowRight className="size-4" />
                </Button>
              )}
            </div>
          </div>
        </>
      )}
      {stage === "committing" && <Committing view={view} />}
      {stage === "committed" && <Committed view={view} />}
      {stage === "reverted" && (
        <Card>
          <CardBody className="text-[0.9375rem]">
            This import was reverted{view.revertedBy ? ` by ${view.revertedBy.name}` : ""}: the {inSentence(P)} it created is archived and its records were removed.
          </CardBody>
        </Card>
      )}
    </Page>
  );
}

function Stepper({ steps, current, onStep }: { steps: { key: string; label: string }[]; current: string; onStep?: (key: string) => void }) {
  const at = steps.findIndex((s) => s.key === current);
  return (
    <ol aria-label="Steps" className="flex flex-wrap items-center gap-2">
      {steps.map((s, i) => {
        const done = i < at;
        const active = i === at;
        const clickable = !!onStep && (s.key === "roles" || s.key === "preview");
        const body = (
          <>
            <span className={cn("grid size-6 place-items-center rounded-full text-[0.8125rem] font-semibold", active ? "bg-white/20 text-white" : done ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-muted")}>
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            {s.label}
          </>
        );
        const cls = cn("flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-sm font-medium", active ? "bg-brand-600 text-white" : done ? "bg-white text-ink ring-1 ring-line" : "text-muted");
        return (
          <li key={s.key} className="flex items-center gap-2" aria-current={active ? "step" : undefined}>
            {i > 0 && <span className="h-px w-6 bg-line" />}
            {clickable && !active ? (
              <button type="button" className={cn(cls, "hover:ring-brand-200")} onClick={() => onStep(s.key)}>
                {body}
              </button>
            ) : (
              <span className={cls}>{body}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Totals({ preview, updating }: { preview: ProjectImportPreview; updating: boolean }) {
  const L = useLabels();
  const added = preview.locations.filter((l) => l.added).length;
  const issues = issueGroups(preview.issues).flatMap((g) => g.issues);
  const warnings = issues.filter((i) => i.severity === "warning").length;
  const notes = issues.length - warnings;
  return (
    <div className="relative">
      <div className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-4 transition-opacity", updating && "opacity-60")}>
        <StatTile label={L("location", "many")} value={preview.locations.length.toLocaleString("en-IN")} sub={added ? `${added} added to complete the tree` : "All from the file"} tone="mint" />
        <StatTile label={`Draft ${inSentence(L("boq_item", "many"))}`} value={preview.boqItems.length.toLocaleString("en-IN")} sub="Unit, quantity and rate to fill" tone="lavender" />
        <StatTile
          label={L("activity", "many")}
          value={preview.activities.count.toLocaleString("en-IN")}
          sub={`${preview.links.toLocaleString("en-IN")} links, ${preview.activities.linked.toLocaleString("en-IN")} to link to work`}
          tone="blue"
        />
        <StatTile
          label="Issues to check"
          value={warnings ? `${warnings.toLocaleString("en-IN")} ${warnings === 1 ? "warning" : "warnings"}` : "No warnings"}
          valueTone={warnings ? "warn" : undefined}
          sub={notes ? `${notes.toLocaleString("en-IN")} ${notes === 1 ? "note" : "notes"} to read` : "No notes"}
          tone={warnings ? "peach" : "mint"}
        />
      </div>
      {updating && (
        <span role="status" className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[0.8125rem] font-medium text-brand-700 shadow-sm">
          <Loader2 className="size-3.5 animate-spin" /> Updating preview
        </span>
      )}
    </div>
  );
}

function Converting({ view }: { view: ProjectImportView }) {
  const L = useLabels();
  if (view.retry) return <ConverterDown view={view} retry={view.retry} />;
  return (
    <Card>
      <CardBody className="flex flex-col items-center py-14 text-center">
        <div className="mb-5 grid size-16 place-items-center rounded-full bg-brand-100 text-brand-600">
          <Loader2 className="size-7 animate-spin" />
        </div>
        <p className="text-xl font-semibold" role="status">
          Reading {view.fileName}
        </p>
        <p className="mt-2 max-w-lg text-[0.9375rem] text-muted">{`Large schedules can take a minute. You can leave this page; the import keeps going and waits for you on the New ${inSentence(L("project"))} page.`}</p>
      </CardBody>
    </Card>
  );
}

/**
 * The schedule converter could not be reached and the job tries again on its own: when, and which attempt of how
 * many, counted down by the second. "Choose another file" discards this import, so an MS Project XML file (which
 * needs no converter) can be uploaded now.
 */
function ConverterDown({ view, retry }: { view: ProjectImportView; retry: NonNullable<ProjectImportView["retry"]> }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const now = useNow();
  const discard = useMutation({
    mutationFn: () => api.del(`/project-imports/${view.id}`),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["project-imports"] });
      void navigate({ to: "/projects/new" });
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Card>
      <CardBody className="flex flex-col items-center py-14 text-center">
        <div className="mb-5 grid size-16 place-items-center rounded-full bg-amber-50 text-warn">
          <ServerOff className="size-7" />
        </div>
        <p className="text-xl font-semibold">{converterDownTitle(L)}</p>
        <p className="tabular mt-2 flex items-center gap-2 text-[0.9375rem] font-medium text-ink" role="status">
          <Loader2 className="size-4 animate-spin text-brand-600" />
          {retryLine(retry, now)}
        </p>
        <p className="mt-2 max-w-lg text-[0.9375rem] text-muted">MS Project .mpp and .mpx and Primavera files need it. To go on now, upload an MS Project XML file instead.</p>
        {view.mine && (
          <Button className="mt-6" loading={discard.isPending} onClick={() => discard.mutate()}>
            Choose another file
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

/** The time now, a new value every second, for a countdown. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function ConvertFailed({ view }: { view: ProjectImportView }) {
  const navigate = useNavigate();
  const L = useLabels();
  const words = convertFailedWords(view.errorKind, view.error, L);
  return (
    <Card>
      <CardBody className="flex flex-col items-center py-14 text-center">
        <div className="mb-5 grid size-16 place-items-center rounded-full bg-red-50 text-bad">
          {view.errorKind === "converter_unavailable" ? <ServerOff className="size-7" /> : <XCircle className="size-7" />}
        </div>
        <p className="text-xl font-semibold">{words.title}</p>
        <p className="mt-2 max-w-lg text-[0.9375rem] text-muted">{words.body}</p>
        <Button variant="primary" className="mt-6" onClick={() => navigate({ to: "/projects/new" })}>
          Upload another file
        </Button>
      </CardBody>
    </Card>
  );
}

function PickProject({ view, onPick, picking, readOnly }: { view: ProjectImportView; onPick: (key: string) => void; picking: string | null | undefined; readOnly: boolean }) {
  const L = useLabels();
  return (
    <Card>
      <CardHeader title={`Which ${inSentence(L("schedule"))}?`} subtitle={`The file holds ${view.fileProjects.length} ${inSentence(L("schedule", "many"))}. Choose the one to create the ${inSentence(L("project"))} from.`} />
      <CardBody className="grid gap-3 md:grid-cols-2">
        {view.fileProjects.map((p) => (
          <button
            key={p.key}
            type="button"
            disabled={readOnly || !!picking}
            onClick={() => onPick(p.key)}
            className="flex items-center justify-between gap-4 rounded-xl border-2 border-line bg-white px-5 py-4 text-left transition-colors hover:border-brand-200 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span>
              <span className="block font-semibold">{p.name}</span>
              <span className="mt-0.5 block text-sm text-muted">
                {p.code ? `${p.code}, ` : ""}
                {p.activities.toLocaleString("en-IN")} {inSentence(L("activity", p.activities === 1 ? "one" : "many"))}
              </span>
            </span>
            {picking === p.key ? <Loader2 className="size-5 animate-spin text-brand-600" /> : <ArrowRight className="size-5 text-brand-600" />}
          </button>
        ))}
      </CardBody>
    </Card>
  );
}

/** The commit's steps as they run: the child batches appear one by one in the import's view. */
function commitSteps(view: ProjectImportView, L: (k: string, f?: "one" | "many" | "short") => string) {
  const batch = (entity: ImportBatchView["entity"]) => view.batches.find((b) => b.entity === entity);
  const order = ["location_node", "boq_item", "activity"] as const;
  const rows: { label: string; state: "done" | "running" | "waiting"; detail?: string }[] = [];
  const started = view.batches.length > 0;
  rows.push({ label: stepLabel("project", L), state: started ? "done" : "running" });
  let prevDone = started;
  for (const e of order) {
    const b = batch(e);
    const done = b?.status === "committed";
    rows.push({ label: stepLabel(e, L), state: done ? "done" : b || prevDone ? "running" : "waiting", detail: done ? `${b!.counts.create.toLocaleString("en-IN")} created` : undefined });
    prevDone = done;
  }
  rows.push({ label: `Calendar and ${inSentence(L("baseline"))} 1`, state: prevDone ? "running" : "waiting" });
  // Only the first unfinished step runs.
  let seen = false;
  return rows.map((r) => {
    if (r.state !== "running") return r;
    if (seen) return { ...r, state: "waiting" as const };
    seen = true;
    return r;
  });
}

function Committing({ view }: { view: ProjectImportView }) {
  const L = useLabels();
  return (
    <Card>
      <CardHeader title={`Creating the ${inSentence(L("project"))}`} subtitle="Each step is an ordinary import, kept in the import log. If one fails, nothing is kept and you can try again." />
      <CardBody>
        <ol className="max-w-xl space-y-3" aria-label="Progress">
          {commitSteps(view, L).map((s) => (
            <li key={s.label} className="flex items-center gap-3 text-[0.9375rem]">
              {s.state === "done" ? <CheckCircle2 className="size-5 text-ok" /> : s.state === "running" ? <Loader2 className="size-5 animate-spin text-brand-600" /> : <Circle className="size-5 text-slate-300" />}
              <span className={cn(s.state === "waiting" && "text-muted")}>{s.label}</span>
              {s.detail && <span className="text-sm text-muted">{s.detail}</span>}
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );
}

function CommitFailed({ view }: { view: ProjectImportView }) {
  const L = useLabels();
  const f = view.result?.failure;
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-6 py-5">
      <div className="flex items-start gap-3">
        <XCircle className="mt-0.5 size-5 shrink-0 text-bad" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-red-900">
            The {inSentence(L("project"))} was not created{f ? `: the ${inSentence(stepLabel(f.entity, L))} step stopped` : ""}
          </p>
          <p className="mt-1 text-sm text-red-900">{f?.message ?? view.error}</p>
          <p className="mt-1 text-sm text-red-800">Change the outline roles or fix the file and upload it again, or try again as it is.</p>
          {f && f.rows.length > 0 && (
            <div className="mt-4 overflow-x-auto rounded-lg border border-red-200 bg-white">
              <table className="w-full text-sm" aria-label="Rows that stopped the step">
                <thead>
                  <tr className="border-b border-red-100 text-left text-[0.8125rem] text-muted">
                    <th className="w-20 px-4 py-2 font-semibold">Row</th>
                    <th className="w-48 px-4 py-2 font-semibold">Line</th>
                    <th className="px-4 py-2 font-semibold">Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {f.rows.map((r) => (
                    <tr key={`${r.rowNumber}-${r.businessKey}`} className="border-b border-red-50 last:border-b-0">
                      <td className="tabular px-4 py-2 text-muted">{r.rowNumber}</td>
                      <td className="px-4 py-2">{r.businessKey}</td>
                      <td className="px-4 py-2">{r.messages.join(" ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Committed({ view }: { view: ProjectImportView }) {
  const L = useLabels();
  const navigate = useNavigate();
  return (
    <Card>
      <CardBody className="flex flex-wrap items-center justify-between gap-4">
        <p className="flex items-center gap-2 text-[0.9375rem]">
          <CheckCircle2 className="size-5 text-ok" />
          The {inSentence(L("project"))} {view.project.code} was created from this file.
        </p>
        {view.projectId && (
          <Button variant="primary" onClick={() => navigate({ to: "/projects/$projectId", params: { projectId: view.projectId! } })}>
            Open {inSentence(L("project"))} <ArrowRight className="size-4" />
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

