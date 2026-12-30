import { ENTITY_DEFINITIONS, type EntityKey, type ImportBatchView } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, FileSpreadsheet, FileStack, History, RotateCcw } from "lucide-react";
import { Fragment, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { SettingsTabs } from "@/features/settings/SettingsTabs";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { batchStatus, importLogPath } from "./imports";
import { logRows } from "./log-rows";

/** What a batch did, in words: "3 new, 2 updated, 1 unchanged, 1 with errors". */
function outcome(b: ImportBatchView): string {
  const c = b.counts;
  if (b.sheet === null && (b.status === "uploaded" || b.status === "failed")) return b.error ?? "";
  if (b.status === "uploaded" || b.status === "failed" || b.status === "validating") return `${b.totalRows.toLocaleString("en-IN")} rows`;
  const parts = [c.create && `${c.create.toLocaleString("en-IN")} new`, c.update && `${c.update.toLocaleString("en-IN")} updated`, b.removed && `${b.removed.toLocaleString("en-IN")} removed`, c.skip && `${c.skip.toLocaleString("en-IN")} unchanged`, c.error && `${c.error.toLocaleString("en-IN")} with errors`];
  return parts.filter(Boolean).join(", ") || "No rows";
}

/**
 * The import log (domain model 20.2): every import of a project, or of the company's own records, newest first, with
 * the file as uploaded and a revert for saved imports whose records are not used downstream.
 */
export function ImportLog({ projectId }: { projectId: string | null }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useAccess();
  const [reverting, setReverting] = useState<ImportBatchView | null>(null);
  const log = useQuery({ queryKey: ["import-log", projectId], queryFn: () => api.get<ImportBatchView[]>(importLogPath(projectId)) });
  const revert = useMutation({
    mutationFn: (b: ImportBatchView) => api.post<ImportBatchView>(`/imports/batches/${b.id}/revert`),
    onSuccess: async (b) => {
      toast("ok", `Import of ${b.fileName} reverted: ${b.counts.create.toLocaleString("en-IN")} removed, ${b.counts.update.toLocaleString("en-IN")} restored${b.removed ? `, ${b.removed.toLocaleString("en-IN")} brought back` : ""}.`);
      setReverting(null);
      await qc.invalidateQueries();
    },
    onError: (e) => {
      setReverting(null);
      toast("error", e.message);
    },
  });
  const what = (entity: EntityKey) => L(ENTITY_DEFINITIONS[entity].labelKey, "many");
  const mayRevert = (b: ImportBatchView) => b.status === "committed" && can(ENTITY_DEFINITIONS[b.entity].module, "create") && (b.counts.update + b.removed === 0 || can(ENTITY_DEFINITIONS[b.entity].module, "edit"));

  // A step of a project import is reverted with the whole import, never on its own.
  const batchRow = (b: ImportBatchView, nested: boolean) => (
    <tr key={b.id} aria-label={b.fileName} className="border-b border-line last:border-b-0">
                    <td className="whitespace-nowrap px-4 py-3 text-muted" title={formatDateTime(b.createdAt)}>
                      {formatTimeAgo(b.createdAt)}
                    </td>
                    <td className={cn("max-w-[18rem] px-4 py-3", nested && "pl-10")}>
                      <a className="flex items-center gap-2 font-medium text-ink hover:text-brand-600" href={`/api/v1/imports/batches/${b.id}/file`} title="Download the file as uploaded">
                        <FileSpreadsheet className="size-4 shrink-0 text-brand-600" />
                        <span className="truncate">{b.fileName}</span>
                      </a>
                    </td>
                    <td className="px-4 py-3">{what(b.entity)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{b.createdBy.name}</td>
                    <td className="px-4 py-3">
                      <Badge tone={batchStatus(b).tone}>{batchStatus(b).label}</Badge>
                      {b.revertedBy && b.revertedAt && (
                        <p className="mt-1 text-[0.8125rem] text-muted" title={formatDateTime(b.revertedAt)}>
                          by {b.revertedBy.name}
                        </p>
                      )}
                    </td>
                    <td className="tabular px-4 py-3 text-muted">{outcome(b)}</td>
                    <td className="px-4 py-3 text-right">
                      {!nested && mayRevert(b) && (
                        <Button size="sm" onClick={() => setReverting(b)}>
                          <RotateCcw className="size-4" /> Revert
                        </Button>
                      )}
                    </td>
                  </tr>
  );

  return (
    <Card>
      <CardHeader title="Import log" subtitle="Every file imported, with what it did. A saved import can be reverted while nothing uses its records." />
      <CardBody>
        {log.isLoading ? (
          <PageLoading />
        ) : log.error ? (
          <ErrorNote error={log.error} />
        ) : log.data!.length === 0 ? (
          <EmptyState icon={History} title="No imports yet" body={projectId ? "Files imported from Excel or a schedule show here." : "Files imported from Excel show here."} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm" aria-label="Imports">
              <thead>
                <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                  <th className="px-4 py-2.5 font-semibold">When</th>
                  <th className="px-4 py-2.5 font-semibold">File</th>
                  <th className="px-4 py-2.5 font-semibold">Records</th>
                  <th className="px-4 py-2.5 font-semibold">By</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Rows</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {logRows(log.data!).map((r) =>
                  r.kind === "batch" ? (
                    batchRow(r.batch, false)
                  ) : (
                    <Fragment key={r.parentImportId}>
                      <tr aria-label={`${L("project")} import`} className="border-b border-line bg-slate-50/70">
                        <td className="whitespace-nowrap px-4 py-3 text-muted" title={formatDateTime(r.batches[0]!.createdAt)}>
                          {formatTimeAgo(r.batches[0]!.createdAt)}
                        </td>
                        <td colSpan={6} className="px-4 py-3">
                          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="flex items-center gap-2 font-medium">
                              <FileStack className="size-4 shrink-0 text-brand-600" />
                              {L("project")} created from a schedule file, in {r.batches.length} {r.batches.length === 1 ? "step" : "steps"}
                            </span>
                            {can("projects", "create") && (
                              <Link to="/projects/new" className="text-[0.8125rem] font-medium text-brand-700 hover:underline">
                                Revert it as a whole on the New {inSentence(L("project"))} page
                              </Link>
                            )}
                          </span>
                        </td>
                      </tr>
                      {r.batches.map((b) => batchRow(b, true))}
                    </Fragment>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
      {reverting && (
        <Modal
          open
          onClose={() => setReverting(null)}
          title="Revert this import?"
          footer={
            <>
              <Button onClick={() => setReverting(null)}>Cancel</Button>
              <Button variant="danger" loading={revert.isPending} onClick={() => revert.mutate(reverting)}>
                Revert import
              </Button>
            </>
          }
        >
          <p className="text-[0.9375rem]">
            {reverting.counts.create > 0 && `The ${reverting.counts.create.toLocaleString("en-IN")} ${inSentence(what(reverting.entity))} it added are removed. `}
            {reverting.counts.update > 0 && `The ${reverting.counts.update.toLocaleString("en-IN")} it changed get back the values they had before. `}
            {reverting.removed > 0 && `The ${reverting.removed.toLocaleString("en-IN")} it removed come back as they were. `}
            Nothing is reverted if a record is used elsewhere or was changed since.
          </p>
        </Modal>
      )}
    </Card>
  );
}

const BACK = "inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline";

/** A project's import log, with a way back to the screen it was opened from (the locations, or the BOQ). */
export function ProjectImportLogPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const router = useRouter();
  return (
    <Page
      title="Import log"
      subtitle={`Files imported into this ${inSentence(L("project"))}`}
      actions={
        router.history.canGoBack() ? (
          <button type="button" onClick={() => router.history.back()} className={BACK}>
            <ArrowLeft className="size-4" /> Back
          </button>
        ) : (
          <Link to="/projects/$projectId/locations" params={{ projectId }} className={BACK}>
            <ArrowLeft className="size-4" /> {L("location", "many")}
          </Link>
        )
      }
    >
      <ImportLog projectId={projectId} />
    </Page>
  );
}

/** The import log of the company's own records (parties). */
export function TenantImportLogPage() {
  const L = useLabels();
  return (
    <Page title={`${L("tenant")} settings`} subtitle={`Excel imports of ${inSentence(L("party", "many"))}`}>
      <SettingsTabs />
      <ImportLog projectId={null} />
    </Page>
  );
}
