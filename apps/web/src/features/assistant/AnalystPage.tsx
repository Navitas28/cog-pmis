import { ADMIN_ROLE, type AssistantRecord, type AssistantUsage } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import type { ColDef } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { Download, Lock, Sparkles, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { gridTheme } from "@/components/grid";
import { Page } from "@/components/Page";
import { Button, EmptyState, ErrorNote, Input, PageLoading, Segmented, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { formatCount, formatDateTime } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { ChatPanel } from "./ChatPanel";
import { useChat } from "./chat-store";
import type { AnalystSearch } from "./search";
import { downloadCsv, formatCell } from "./table";
import { RecentChats } from "./RecentChats";

const route = getRouteApi("/app/analyst");
const ALL = "all";

/** Cortex Analyst as a page: the conversation, its last table, and what was asked before and what that took. */
export function AnalystPage() {
  const L = useLabels();
  const { can, access } = useAccess();
  const admin = access?.role.key === ADMIN_ROLE;
  const { tab: asked = "chat", project } = route.useSearch();
  // Usage is for admins only; a link to it opens the conversation for anyone else.
  const tab = asked === "usage" && !admin ? "chat" : asked;
  const navigate = route.useNavigate();
  const go = (change: AnalystSearch) => void navigate({ search: (s: AnalystSearch) => ({ ...s, ...change }) });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  if (!can("assistant", "view"))
    return (
      <Page title={L("assistant")}>
        <EmptyState icon={Lock} title="Not available for your role" body="Ask an admin if you need it." />
      </Page>
    );
  return (
    <Page
      title={L("assistant")}
      subtitle={`Answers from the records of your ${L("project", "many").toLowerCase()}. It reads and never changes anything.`}
      wide
      actions={
        <Dropdown
          ariaLabel={`${L("project")} the questions are about`}
          value={project ?? ALL}
          onChange={(v) => go({ project: v === ALL ? undefined : v })}
          options={[{ value: ALL, label: `All ${L("project", "many").toLowerCase()}` }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.code }))]}
        />
      }
    >
      <Segmented value={tab} onChange={(t) => go({ tab: t })} options={[{ value: "chat", label: "Assistant" }, { value: "table", label: "Table" }, { value: "conversations", label: "Conversations" }, ...(admin ? [{ value: "usage" as const, label: "Usage" }] : [])]} />
      {tab === "chat" && (
        <div className="flex h-[calc(100dvh-14rem)] min-h-96 gap-4">
          <RecentChats className="w-64 shrink-0 py-2 max-lg:hidden" />
          <div className="min-w-0 flex-1 overflow-hidden rounded-2xl border border-line bg-canvas">
            <ChatPanel projectId={project} onOpenTable={() => go({ tab: "table" })} />
          </div>
        </div>
      )}
      {tab === "table" && <FullTable />}
      {tab === "conversations" && <Conversations />}
      {tab === "usage" && <Usage />}
    </Page>
  );
}

function FullTable() {
  const { table } = useChat();
  const [filter, setFilter] = useState("");
  const columns = useMemo<ColDef[]>(
    () => table?.columns.map((headerName, i) => ({ headerName, valueGetter: (p) => p.data[i], valueFormatter: (p) => formatCell(p.value), type: table.rows.some((r) => typeof r[i] === "number") ? "rightAligned" : undefined })) ?? [],
    [table],
  );
  if (!table) return <EmptyState icon={Table2} title="No table open" body="Ask for a list, then choose Open full table under the answer." />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="mr-auto font-semibold text-ink">{table.title} <span className="font-normal text-muted">({formatCount(table.rows.length)})</span></p>
        <Input className="w-64" aria-label="Search the table" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {table.canExport && <Button onClick={() => downloadCsv(table)}><Download className="size-4" /> Download CSV</Button>}
      </div>
      <div className="h-[calc(100dvh-18rem)] min-h-80">
        <AgGridReact theme={gridTheme} rowData={table.rows} columnDefs={columns} quickFilterText={filter} defaultColDef={{ sortable: true, resizable: true, minWidth: 110 }} autoSizeStrategy={{ type: "fitCellContents" }} />
      </div>
    </div>
  );
}

/** The person's own questions and what each took (ADR 0045): only they see them, for 90 days. */
function Conversations() {
  const q = useQuery({ queryKey: ["assistant", "questions"], queryFn: () => api.get<AssistantRecord[]>("/assistant/questions"), staleTime: 0 });
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data) return <PageLoading />;
  const records = q.data;
  if (!records.length) return <EmptyState icon={Sparkles} title="Nothing asked yet" body="Your questions show up here once they are asked, and are kept for 90 days." />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Your own questions, kept for 90 days after the last question of their chat. Only you see them; your company's admins see how much the assistant is used, not what you asked.</p>
      {records.map((r) => (
        <details key={r.id} className="rounded-xl border border-line bg-white px-4 py-3">
          <summary>
            <span className="whitespace-pre-wrap font-medium text-ink">{r.question}</span>
            <span className="ml-2 text-[0.8125rem] text-muted">{[r.askedBy, formatDateTime(r.askedAt), r.action === "error" ? "failed" : r.action === "clarify" ? "asked back" : r.action].filter(Boolean).join(" · ")}</span>
          </summary>
          {r.hidden ? <p className="mt-3 text-sm italic text-muted">Answer hidden: your access has changed since this was asked.</p> : <p className="mt-3 whitespace-pre-wrap text-sm text-ink">{r.answer}</p>}
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.8125rem] [&_dt]:text-muted">
            <dt>Records read</dt>
            <dd>{r.steps.map((s) => `${s.op.replace(/_/g, " ")} (${s.ok ? formatCount(s.rows) : "failed"})`).join(", ") || "None"}</dd>
            <dt>Handbook</dt>
            <dd>{r.knowledge.join(", ") || "None"}</dd>
            <dt>Model</dt>
            <dd>{[...new Set(r.calls.filter((c) => c.status === 200).map((c) => c.model))].join(", ") || "None"}</dd>
            <dt>Took</dt>
            <dd>{(r.ms / 1000).toFixed(1)} s, {r.tokens ? `${formatCount(r.tokens)} tokens` : "no language model"}</dd>
            {r.unverified.length > 0 && <><dt>To check</dt><dd className="text-warn">{r.unverified.join(", ")}</dd></>}
          </dl>
        </details>
      ))}
    </div>
  );
}

/** What the company's questions of the last 30 days took, for its admin (ADR 0045): never what was asked. */
function Usage() {
  const q = useQuery({ queryKey: ["assistant", "usage"], queryFn: () => api.get<AssistantUsage>("/assistant/usage"), staleTime: 0 });
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data) return <PageLoading />;
  const u = q.data;
  const note = <p className="text-sm text-muted">Everyone in the company, over the last 30 days.</p>;
  return (
    <div className="space-y-4">
      {note}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Questions" value={formatCount(u.questions)} sub={`${formatCount(u.failed)} failed`} />
        <StatTile label="Without the language model" value={formatCount(u.free)} sub="Answered from the records directly" tone="mint" />
        <StatTile label="Tokens" value={formatCount(u.tokens)} sub="Read, thought and written" tone="blue" />
        <StatTile label="Average time" value={`${u.averageSeconds.toFixed(1)} s`} tone="peach" />
      </div>
      {u.models.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="tabular w-full text-left text-sm [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-2 [&_th]:px-4 [&_th]:py-2 [&_th]:font-medium [&_th]:text-muted">
            <thead><tr><th>Model</th><th>Requests</th><th>Refused or failed</th><th>Tokens read</th><th>Tokens written</th></tr></thead>
            <tbody>{u.models.map((m) => <tr key={m.model}><td>{m.model}</td><td>{formatCount(m.requests)}</td><td>{formatCount(m.failed)}</td><td>{formatCount(m.read)}</td><td>{formatCount(m.written)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
