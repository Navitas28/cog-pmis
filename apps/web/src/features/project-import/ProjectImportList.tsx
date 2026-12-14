import type { ProjectImportListItem, ProjectImportView } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, FileText, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { STATUS_WORDS } from "./words";

export const PROJECT_IMPORTS_KEY = ["project-imports"] as const;

/**
 * The company's project imports (ADR 0026), newest first: open one still in progress, open the project one created,
 * or revert one, which archives its project when nothing else was added to it.
 */
export function ProjectImportList() {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const P = inSentence(L("project"));
  const list = useQuery({ queryKey: PROJECT_IMPORTS_KEY, queryFn: () => api.get<ProjectImportListItem[]>("/project-imports") });
  const [reverting, setReverting] = useState<ProjectImportListItem | null>(null);
  const revert = useMutation({
    mutationFn: (id: string) => api.post<ProjectImportView>(`/project-imports/${id}/revert`),
    onSuccess: async (v) => {
      setReverting(null);
      toast("ok", `Import of ${v.fileName} reverted. The ${P} ${v.project.code} is archived.`);
      await qc.invalidateQueries();
    },
  });
  const close = () => {
    setReverting(null);
    revert.reset();
  };
  if (!list.data?.length) return null;

  return (
    <Card>
      <CardHeader title={`${L("project", "many")} from schedule files`} subtitle={`Imports started here. A created ${P} can be reverted while nothing was added to it or changed in it since.`} />
      <CardBody>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm" aria-label={`${L("project")} imports`}>
            <thead>
              <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                <th className="px-4 py-2.5 font-semibold">When</th>
                <th className="px-4 py-2.5 font-semibold">File</th>
                <th className="px-4 py-2.5 font-semibold">{L("project")}</th>
                <th className="px-4 py-2.5 font-semibold">By</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((i) => {
                const s = STATUS_WORDS[i.status];
                return (
                  <tr key={i.id} aria-label={`${i.project.code} ${i.fileName}`} className="h-[3.25rem] border-b border-line last:border-b-0">
                    <td className="whitespace-nowrap px-4 py-3 text-muted" title={formatDateTime(i.createdAt)}>
                      {formatTimeAgo(i.createdAt)}
                    </td>
                    <td className="max-w-[16rem] px-4 py-3">
                      <span className="flex items-center gap-2 font-medium">
                        <FileText className="size-4 shrink-0 text-brand-600" />
                        <span className="truncate">{i.fileName}</span>
                      </span>
                    </td>
                    <td className="max-w-[18rem] px-4 py-3">
                      {i.status === "committed" && i.projectId ? (
                        <Link to="/projects/$projectId" params={{ projectId: i.projectId }} className="font-medium text-brand-700 hover:underline">
                          {i.project.code}: {i.project.name}
                        </Link>
                      ) : (
                        <span className="text-ink">
                          {i.project.code}: {i.project.name}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{i.createdBy.name}</td>
                    <td className="px-4 py-3">
                      <Badge tone={s.tone}>{s.label}</Badge>
                      {i.status === "failed" && i.error && <p className="mt-1 max-w-[16rem] truncate text-[0.8125rem] text-muted" title={i.error}>{i.error}</p>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {i.status === "committed" ? (
                        <Button size="sm" onClick={() => setReverting(i)}>
                          <RotateCcw className="size-4" /> Revert
                        </Button>
                      ) : i.status !== "reverted" ? (
                        <Link to="/project-imports/$importId" params={{ importId: i.id }} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
                          Open <ArrowRight className="size-4" />
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardBody>
      {reverting && (
        <Modal
          open
          onClose={close}
          title="Revert this import?"
          footer={
            <>
              <Button onClick={close}>{revert.error ? "Close" : "Cancel"}</Button>
              {!revert.error && (
                <Button variant="danger" loading={revert.isPending} onClick={() => revert.mutate(reverting.id)}>
                  Revert import
                </Button>
              )}
            </>
          }
        >
          <p className="text-[0.9375rem]">
            The {P} {reverting.project.code} is archived, and the {inSentence(L("location", "many"))}, {inSentence(L("boq_item", "many"))}, {inSentence(L("activity", "many"))} and {inSentence(L("baseline"))} 1 it
            created are removed. This is refused when anything else was added to the {P} since, or a record it created was changed.
          </p>
          {revert.error && (
            <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {revert.error.message}
            </p>
          )}
        </Modal>
      )}
    </Card>
  );
}
