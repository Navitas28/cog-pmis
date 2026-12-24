import {
  STATUTORY_APPROVAL_STATUS_NAMES,
  STATUTORY_APPROVAL_STATUSES,
  STATUTORY_DOCUMENT_KIND_NAMES,
  STATUTORY_DOCUMENT_KINDS,
  STATUTORY_DOCUMENT_STATUS_NAMES,
  type StatutoryApproval,
  type StatutoryApprovalStatus,
  type StatutoryDocument,
  type StatutoryDocumentKind,
} from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Check, Download, ExternalLink, FileText, Landmark, Plus, Trash2, Upload, X } from "lucide-react";
import { type FormEvent, type RefObject, useRef, useState } from "react";
import { Drawer, useToast } from "@/components/overlay";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, Select, StatTile } from "@/components/ui";
import { useAccess, useMe } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatBytes, formatDate, formatDateTime, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { documentProblem, uploadStatutoryDocument } from "@/lib/uploads";

const approvalsKey = (projectId: string) => ["statutory", projectId] as const;
const documentsKey = (projectId: string, approvalId: string) => ["statutory", projectId, approvalId, "documents"] as const;

const DOC_TONE = { submitted: "warn", verified: "ok", rejected: "bad" } as const;

/** Colour of each register status in the status column, kept when the select is read-only. */
const STATUS_TONE: Record<StatutoryApprovalStatus, string> = {
  not_due: "border-slate-200 bg-slate-50 text-slate-500 disabled:bg-slate-50 disabled:text-slate-500",
  not_submitted: "border-slate-300 bg-slate-100 text-slate-700 disabled:bg-slate-100 disabled:text-slate-700",
  submitted: "border-brand-200 bg-brand-50 text-brand-700 disabled:bg-brand-50 disabled:text-brand-700",
  in_review: "border-amber-200 bg-amber-50 text-amber-800 disabled:bg-amber-50 disabled:text-amber-800",
  approved: "border-green-200 bg-green-50 text-green-700 disabled:bg-green-50 disabled:text-green-700",
  rejected: "border-red-200 bg-red-50 text-red-700 disabled:bg-red-50 disabled:text-red-700",
};

const isOverdue = (a: StatutoryApproval) => !!a.dueDate && a.dueDate < todayIso() && a.status !== "approved";

/**
 * Register figures for the tiles. Waiting means submitted to the authority or in its review.
 * Overdue means past its due date and not approved; rejected counts the approvals the authority refused.
 */
export function statutoryKpis(approvals: StatutoryApproval[]) {
  return {
    total: approvals.length,
    approved: approvals.filter((a) => a.status === "approved").length,
    waiting: approvals.filter((a) => a.status === "submitted" || a.status === "in_review").length,
    overdue: approvals.filter(isOverdue).length,
    rejected: approvals.filter((a) => a.status === "rejected").length,
  };
}

const documentTotal = (d: StatutoryApproval["documents"]) => d.verified + d.submitted + d.rejected;

/** "2 verified", "1 waiting", "1 rejected" as coloured badges for the documents column. */
function DocumentCounts({ counts }: { counts: StatutoryApproval["documents"] }) {
  if (documentTotal(counts) === 0) return <span className="text-muted">None</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {counts.verified > 0 && <Badge tone="ok">{counts.verified} verified</Badge>}
      {counts.submitted > 0 && <Badge tone="warn">{counts.submitted} waiting</Badge>}
      {counts.rejected > 0 && <Badge tone="bad">{counts.rejected} rejected</Badge>}
    </span>
  );
}

/** `?open=<approval id>` opens an approval's documents; `?document=<id>` opens the approval of that document (notifications link here). */
export interface StatutorySearch {
  open?: string;
  document?: string;
}
export const validateStatutorySearch = (s: Record<string, unknown>): StatutorySearch => ({
  open: typeof s.open === "string" ? s.open : undefined,
  document: typeof s.document === "string" ? s.document : undefined,
});

/** Statutory approvals register of a project and the documents behind each (domain model 16.1). */
export function StatutoryApprovalsPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can } = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: approvalsKey(projectId), queryFn: () => api.get<StatutoryApproval[]>(`/projects/${projectId}/statutory-approvals`) });
  const [editing, setEditing] = useState<StatutoryApproval | "new" | null>(null);
  const search = useSearch({ strict: false }) as StatutorySearch;
  const navigate = useNavigate();
  const linked = useQuery({
    queryKey: ["statutory", projectId, "document", search.document],
    queryFn: () =>
      api.get<StatutoryDocument>(`/projects/${projectId}/statutory-approvals/documents/${search.document}`).catch((e: unknown) => {
        toast("error", `This ${inSentence(L("statutory_document"))} is no longer here`);
        throw e;
      }),
    enabled: !!search.document,
    retry: false,
  });
  // The drawer shows the approval picked on the page, else the one the link names until it is closed.
  const [picked, setPicked] = useState<string | null>(null);
  const linkKey = search.open ?? search.document ?? null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (linkKey === null && dismissed !== null) setDismissed(null);
  const documentsOf = picked ?? (linkKey && linkKey !== dismissed ? (search.open ?? linked.data?.approvalId ?? null) : null);
  const closeDocuments = () => {
    setPicked(null);
    setDismissed(linkKey);
    if (search.open || search.document) void navigate({ to: "/projects/$projectId/statutory", params: { projectId }, search: {}, replace: true });
  };
  // A document opened from a notification and then deleted: the address names its approval instead, so the refresh
  // after the delete does not look the document up again and report it gone.
  const forgetLinkedDocument = async (documentId: string, approvalId: string) => {
    if (search.document !== documentId) return;
    setDismissed(null);
    await navigate({ to: "/projects/$projectId/statutory", params: { projectId }, search: { open: approvalId }, replace: true });
  };

  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: StatutoryApprovalStatus }) => api.patch(`/projects/${projectId}/statutory-approvals/${v.id}`, { status: v.status }),
    onSuccess: async () => {
      toast("ok", "Status updated");
      await qc.invalidateQueries({ queryKey: approvalsKey(projectId) });
    },
    onError: (e) => toast("error", e.message),
  });

  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const approvals = list.data ?? [];
  const waiting = approvals.reduce((s, a) => s + a.documents.submitted, 0);
  const kpis = statutoryKpis(approvals);
  const waitingText = `${waiting} ${inSentence(L("statutory_document", waiting === 1 ? "one" : "many"))} waiting for verification`;
  const canEdit = can("statutory", "edit");
  const open = approvals.find((a) => a.id === documentsOf) ?? null;

  return (
    <Page
      title={L("statutory_approval", "many")}
      subtitle="Track authority, status, due date and dependency."
      titleAside={waiting > 0 ? <Badge tone="warn">{waitingText}</Badge> : undefined}
      actions={
        can("statutory", "create") && (
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> Add {inSentence(L("statutory_approval"))}
          </Button>
        )
      }
    >
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-5">
        <StatTile tone="lavender" label={`Total ${inSentence(L("statutory_approval", "many"))}`} value={kpis.total} sub="On this project" />
        <StatTile tone="mint" label="Approved" value={kpis.approved} valueTone={kpis.approved > 0 ? "ok" : undefined} sub={kpis.total ? `${Math.round((kpis.approved / kpis.total) * 100)}% of all` : "None yet"} />
        <StatTile tone="blue" label="Waiting for approval" value={kpis.waiting} valueTone={kpis.waiting > 0 ? "warn" : undefined} sub={`Submitted or in review with the ${inSentence(L("authority"))}`} />
        <StatTile tone="peach" label="Overdue" value={kpis.overdue} valueTone={kpis.overdue > 0 ? "bad" : undefined} sub="Past due date, not approved" />
        <StatTile tone="peach" label="Rejected" value={kpis.rejected} valueTone={kpis.rejected > 0 ? "bad" : undefined} sub={`Refused by the ${inSentence(L("authority"))}`} />
      </div>

      <Card>
        <CardHeader title={L("statutory_approval", "many")} subtitle={waiting > 0 ? `${waitingText} across the project.` : `No ${inSentence(L("statutory_document", "many"))} waiting for verification.`} />
        <CardBody className="pt-2">
          {approvals.length === 0 ? (
            <EmptyState
              icon={Landmark}
              title={`No ${inSentence(L("statutory_approval", "many"))} yet`}
              body={`List the ${inSentence(L("statutory_approval", "many"))} the project needs from each ${inSentence(L("authority"))}, then upload the ${inSentence(L("statutory_document", "many"))} behind them.`}
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{L("statutory_approval")}</th>
                    <th className="px-4 py-2.5 font-medium">{L("authority")}</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Due date</th>
                    <th className="px-4 py-2.5 font-medium">Dependency / note</th>
                    <th className="px-4 py-2.5 font-medium">{L("statutory_document", "many")}</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {approvals.map((a) => {
                    return (
                      <tr key={a.id} className="border-t border-line hover:bg-slate-50/60">
                        <td className="px-4 py-3 font-semibold">
                          {canEdit ? (
                            <button type="button" className="text-left hover:text-brand-600 hover:underline" onClick={() => setEditing(a)}>
                              {a.name}
                            </button>
                          ) : (
                            a.name
                          )}
                          {a.referenceNo && <p className="text-[0.8125rem] font-normal text-muted">Ref {a.referenceNo}</p>}
                        </td>
                        <td className="px-4 py-3">{a.authority}</td>
                        <td className="px-4 py-3">
                          <Select aria-label={`Status of ${a.name}`} value={a.status} disabled={!canEdit || setStatus.isPending} onChange={(e) => setStatus.mutate({ id: a.id, status: e.target.value as StatutoryApprovalStatus })} className={cn("min-w-40 font-medium", STATUS_TONE[a.status])}>
                            {STATUTORY_APPROVAL_STATUSES.map((s) => (
                              <option key={s} value={s} className="bg-white text-ink">
                                {STATUTORY_APPROVAL_STATUS_NAMES[s]}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className={cn("whitespace-nowrap px-4 py-3", a.status === "approved" ? "font-medium text-ok" : isOverdue(a) && "font-medium text-bad")}>{formatDate(a.dueDate)}</td>
                        <td className="max-w-xs px-4 py-3 text-muted">{a.note ?? "-"}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <DocumentCounts counts={a.documents} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          {documentTotal(a.documents) === 0 && can("statutory", "create") ? (
                            <Button size="sm" onClick={() => setPicked(a.id)}>
                              <Upload className="size-4" /> Upload
                            </Button>
                          ) : (
                            <Button size="sm" onClick={() => setPicked(a.id)}>
                              <FileText className="size-4" /> {L("statutory_document", "many")}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {editing && <ApprovalFormDrawer projectId={projectId} approval={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <Drawer open={!!open} onClose={closeDocuments} title={open?.name ?? L("statutory_document", "many")} subtitle={open ? `${open.authority} - ${L("statutory_document", "many")}` : undefined}>
        {open && <ApprovalDocuments projectId={projectId} approvalId={open.id} status={open.status} onDeleted={(id) => forgetLinkedDocument(id, open.id)} />}
      </Drawer>
    </Page>
  );
}

/** The fields of an edit form that differ from the approval as it was loaded. */
export function changedFields<T extends Record<string, unknown>>(approval: Partial<Record<keyof T, unknown>>, body: T): Partial<T> {
  return Object.fromEntries(Object.entries(body).filter(([k, v]) => (approval[k as keyof T] ?? null) !== v)) as Partial<T>;
}

/** Add or edit form of an approval, in a drawer. Delete is offered when editing, with the delete permission. */
function ApprovalFormDrawer({ projectId, approval, onClose }: { projectId: string; approval: StatutoryApproval | null; onClose: () => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(approval?.name ?? "");
  const [authority, setAuthority] = useState(approval?.authority ?? "");
  const [status, setStatus] = useState<StatutoryApprovalStatus>(approval?.status ?? "not_submitted");
  const [dueDate, setDueDate] = useState(approval?.dueDate ?? "");
  const [referenceNo, setReferenceNo] = useState(approval?.referenceNo ?? "");
  const [approvedOn, setApprovedOn] = useState(approval?.approvedOn ?? "");
  const [validUntil, setValidUntil] = useState(approval?.validUntil ?? "");
  const [note, setNote] = useState(approval?.note ?? "");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Optional first document, only when adding: uploaded once the approval is saved, with the form's reference number.
  const [docKind, setDocKind] = useState<StatutoryDocumentKind>("application");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docProblem, setDocProblem] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const missing = !name.trim() ? `Enter the ${inSentence(L("statutory_approval"))}` : !authority.trim() ? `Enter the ${inSentence(L("authority"))}` : null;
  const base = `/projects/${projectId}/statutory-approvals`;
  const done = async (message: string) => {
    toast("ok", message);
    await qc.invalidateQueries({ queryKey: approvalsKey(projectId) });
    onClose();
  };
  const save = useMutation({
    mutationFn: async () => {
      const body = { name: name.trim(), authority: authority.trim(), status, dueDate: dueDate || null, referenceNo: referenceNo.trim() || null, approvedOn: approvedOn || null, validUntil: validUntil || null, note: note.trim() || null };
      if (approval) {
        // Only what was changed here: the status moves on its own as documents come in, and must not be put back.
        const changes = changedFields(approval, body);
        if (!Object.keys(changes).length) return "No changes";
        await api.patch(`${base}/${approval.id}`, changes);
        return "Saved";
      }
      const created = await api.post<StatutoryApproval>(base, body);
      if (!docFile) return `${L("statutory_approval")} added`;
      try {
        await uploadStatutoryDocument({ projectId, approvalId: created.id, file: docFile, kind: docKind, referenceNo, onProgress: setProgress });
      } catch (e) {
        // The approval is saved; the file can be uploaded again from its documents.
        await qc.invalidateQueries({ queryKey: approvalsKey(projectId) });
        onClose();
        throw new Error(`${L("statutory_approval")} added, but the file was not uploaded: ${(e as Error).message}`, { cause: e });
      }
      return `${L("statutory_approval")} added with its file`;
    },
    onSuccess: (message) => done(message),
    onError: (e) => toast("error", e.message),
    onSettled: () => setProgress(null),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`${base}/${approval!.id}`),
    onSuccess: () => done("Deleted"),
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!missing && !docProblem) save.mutate();
  };
  const canDelete = !!approval && can("statutory", "delete");
  return (
    <Drawer
      open
      onClose={onClose}
      title={approval ? `Edit ${inSentence(L("statutory_approval"))}` : `Add ${inSentence(L("statutory_approval"))}`}
      footer={
        <>
          {canDelete &&
            (confirmingDelete ? (
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                Confirm delete
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmingDelete(true)}>
                <Trash2 className="size-4" /> Delete
              </Button>
            ))}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!!missing || !!docProblem} title={missing ?? docProblem ?? undefined} onClick={submit}>
            {save.isPending && progress !== null ? `Uploading ${Math.round(progress * 100)}%` : "Save"}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label={L("statutory_approval")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Fire NOC" autoFocus />
        </Field>
        <Field label={L("authority")}>
          <Input value={authority} onChange={(e) => setAuthority(e.target.value)} placeholder="Fire department" />
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as StatutoryApprovalStatus)}>
            {STATUTORY_APPROVAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUTORY_APPROVAL_STATUS_NAMES[s]}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Due date">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label="Reference no.">
            <Input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} />
          </Field>
          <Field label="Approved on">
            <Input type="date" value={approvedOn} onChange={(e) => setApprovedOn(e.target.value)} />
          </Field>
          <Field label="Valid until">
            <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          </Field>
        </div>
        <Field label="Dependency / note">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus-visible:outline-2 focus-visible:outline-brand-500" />
        </Field>
        {!approval && (
          <fieldset className="space-y-3 rounded-xl bg-slate-50 p-4">
            <legend className="sr-only">Upload a file</legend>
            <p className="text-sm font-medium">
              Upload a file <span className="font-normal text-muted">(optional)</span>
            </p>
            <DocumentPicker
              kind={docKind}
              onKind={setDocKind}
              onFile={(f, problem) => {
                setDocFile(f);
                setDocProblem(problem);
              }}
              problem={docProblem}
              disabled={save.isPending}
              fileHint="PDF, JPEG, PNG or WebP, up to 25 MB. Saved with the reference no. above."
            />
          </fieldset>
        )}
      </form>
    </Drawer>
  );
}

/**
 * The documents of one approval: upload, open, download, verify or reject, replace, delete. Above them, Approve once
 * any document is verified and Reject once any is rejected, for the people who can edit the approval.
 */
export function ApprovalDocuments({
  projectId,
  approvalId,
  status,
  onDeleted,
}: {
  projectId: string;
  approvalId: string;
  status: StatutoryApprovalStatus;
  /** Called after a document is deleted, before the lists are refreshed. */
  onDeleted?: (documentId: string) => unknown;
}) {
  const L = useLabels();
  const { can } = useAccess();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const myId = me?.identity?.id;
  const base = `/projects/${projectId}/statutory-approvals`;
  const docs = useQuery({ queryKey: documentsKey(projectId, approvalId), queryFn: () => api.get<StatutoryDocument[]>(`${base}/${approvalId}/documents`) });
  const [rejecting, setRejecting] = useState<{ id: string; comment: string } | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: approvalsKey(projectId) });
    await qc.invalidateQueries({ queryKey: documentsKey(projectId, approvalId) });
  };
  const verify = useMutation({
    mutationFn: (id: string) => api.post(`${base}/documents/${id}/verify`, {}),
    onSuccess: async () => {
      toast("ok", `${L("statutory_document")} verified`);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const reject = useMutation({
    mutationFn: (v: { id: string; comment: string }) => api.post(`${base}/documents/${v.id}/reject`, { comment: v.comment.trim() }),
    onSuccess: async () => {
      toast("ok", `${L("statutory_document")} rejected`);
      setRejecting(null);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const decideApproval = useMutation({
    mutationFn: (to: "approved" | "rejected") => api.patch(`${base}/${approvalId}`, { status: to }),
    onSuccess: async (_, to) => {
      toast("ok", `${L("statutory_approval")} ${STATUTORY_APPROVAL_STATUS_NAMES[to].toLowerCase()}`);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`${base}/documents/${id}`),
    onSuccess: async (_, id) => {
      toast("ok", "Deleted");
      await onDeleted?.(id);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  const list = docs.data ?? [];
  const canApprove = can("statutory", "edit") && status !== "approved" && list.some((d) => d.status === "verified");
  // A rejected document that was replaced is settled and no longer argues for rejecting the approval.
  const canReject = can("statutory", "edit") && status !== "rejected" && list.some((d) => d.status === "rejected" && !d.replacedBy);

  return (
    <div className="space-y-5">
      {(canApprove || canReject) && (
        <div className="flex flex-wrap gap-2">
          {canApprove && (
            <Button variant="primary" loading={decideApproval.isPending && decideApproval.variables === "approved"} disabled={decideApproval.isPending} onClick={() => decideApproval.mutate("approved")}>
              <Check className="size-4" /> Approve
            </Button>
          )}
          {canReject && (
            <Button variant="danger" loading={decideApproval.isPending && decideApproval.variables === "rejected"} disabled={decideApproval.isPending} onClick={() => decideApproval.mutate("rejected")}>
              <X className="size-4" /> Reject
            </Button>
          )}
        </div>
      )}
      {can("statutory", "create") && <UploadForm projectId={projectId} approvalId={approvalId} replacesId={null} onUploaded={refresh} />}
      {docs.isLoading ? (
        <PageLoading />
      ) : docs.error ? (
        <ErrorNote error={docs.error} />
      ) : (docs.data ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">No {inSentence(L("statutory_document", "many"))} uploaded yet.</p>
      ) : (
        <ul className="space-y-3">
          {docs.data!.map((d) => {
            const mine = !!myId && d.uploadedBy?.id === myId;
            const pending = d.status === "submitted";
            const file = `/api/v1${base}/documents/${d.id}/file`;
            return (
              <li key={d.id} className="rounded-xl border border-line p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[0.8125rem] text-muted">{STATUTORY_DOCUMENT_KIND_NAMES[d.kind]}</p>
                    <p className="break-words font-medium">{d.fileName}</p>
                    <p className="text-[0.8125rem] text-muted">
                      {d.referenceNo ? `Ref ${d.referenceNo} - ` : ""}
                      {formatBytes(d.sizeBytes)}
                    </p>
                  </div>
                  <Badge tone={DOC_TONE[d.status]}>{STATUTORY_DOCUMENT_STATUS_NAMES[d.status]}</Badge>
                </div>
                <p className="mt-2 text-[0.8125rem] text-muted">
                  Uploaded by {d.uploadedBy?.name ?? "unknown"}
                  {d.uploadedAt ? ` on ${formatDateTime(d.uploadedAt)}` : ""}
                </p>
                {d.reviewedAt && (
                  <p className="text-[0.8125rem] text-muted">
                    {d.status === "verified" ? "Verified" : "Rejected"} by {d.reviewedBy?.name ?? "unknown"} on {formatDateTime(d.reviewedAt)}
                  </p>
                )}
                {d.reviewComment && <p className="mt-1 text-sm">{d.reviewComment}</p>}
                {d.replacedBy && <p className="mt-1 text-[0.8125rem] font-medium text-ok">Replaced by {d.replacedBy.fileName}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <a href={file} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[0.8125rem] font-medium hover:bg-slate-50">
                    <ExternalLink className="size-4" /> Open
                  </a>
                  <a href={`${file}?download=1`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[0.8125rem] font-medium hover:bg-slate-50">
                    <Download className="size-4" /> Download
                  </a>
                  {pending && !mine && can("statutory", "approve") && (
                    <Button size="sm" variant="primary" loading={verify.isPending && verify.variables === d.id} onClick={() => verify.mutate(d.id)}>
                      Verify
                    </Button>
                  )}
                  {pending && !mine && can("statutory", "reject") && (
                    <Button size="sm" onClick={() => setRejecting({ id: d.id, comment: "" })}>
                      Reject
                    </Button>
                  )}
                  {d.status === "rejected" && !d.replacedBy && can("statutory", "create") && (
                    <Button size="sm" onClick={() => setReplacing(replacing === d.id ? null : d.id)}>
                      <Upload className="size-4" /> Upload replacement
                    </Button>
                  )}
                  {d.status !== "verified" && ((mine && can("statutory", "create")) || can("statutory", "delete")) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ${d.fileName}`}
                      loading={remove.isPending && remove.variables === d.id}
                      onClick={() => {
                        if (window.confirm(`Delete ${d.fileName}?`)) remove.mutate(d.id);
                      }}
                    >
                      <Trash2 className="size-4" /> Delete
                    </Button>
                  )}
                </div>
                {rejecting?.id === d.id && (
                  <div className="mt-3 space-y-2">
                    <Field label="Why is it rejected?">
                      <textarea value={rejecting.comment} onChange={(e) => setRejecting({ id: d.id, comment: e.target.value })} rows={2} autoFocus className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-500" />
                    </Field>
                    <div className="flex gap-2">
                      <Button size="sm" variant="danger" loading={reject.isPending} disabled={!rejecting.comment.trim()} onClick={() => reject.mutate(rejecting)}>
                        Reject {inSentence(L("statutory_document"))}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
                {replacing === d.id && (
                  <div className="mt-3 border-t border-line pt-3">
                    <UploadForm
                      projectId={projectId}
                      approvalId={approvalId}
                      replacesId={d.id}
                      initialKind={d.kind}
                      onUploaded={async () => {
                        setReplacing(null);
                        await refresh();
                      }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Kind and file pickers with an Upload button. Checks type and size before anything is sent. */
function UploadForm({ projectId, approvalId, replacesId, initialKind = "supporting", onUploaded }: { projectId: string; approvalId: string; replacesId: string | null; initialKind?: StatutoryDocumentKind; onUploaded: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<StatutoryDocumentKind>(initialKind);
  const [referenceNo, setReferenceNo] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: () => uploadStatutoryDocument({ projectId, approvalId, file: file!, kind, replacesId, referenceNo, onProgress: setProgress }),
    onSuccess: async () => {
      toast("ok", replacesId ? "Replacement uploaded" : `${L("statutory_document")} uploaded`);
      setFile(null);
      setReferenceNo("");
      if (input.current) input.current.value = "";
      await onUploaded();
    },
    onError: (e) => setProblem(e.message),
    onSettled: () => setProgress(null),
  });
  return (
    <div className="space-y-3 rounded-xl bg-slate-50 p-4">
      <DocumentPicker
        kind={kind}
        onKind={setKind}
        referenceNo={referenceNo}
        onReferenceNo={setReferenceNo}
        onFile={(f, fileProblem) => {
          setFile(f);
          setProblem(fileProblem);
        }}
        problem={problem}
        disabled={upload.isPending}
        inputRef={input}
        fileHint="PDF, JPEG, PNG or WebP, up to 25 MB."
      />
      <Button variant="primary" size="sm" loading={upload.isPending} disabled={!file || !!problem} onClick={() => upload.mutate()}>
        <Upload className="size-4" /> {upload.isPending && progress !== null ? `Uploading ${Math.round(progress * 100)}%` : replacesId ? "Upload replacement" : "Upload"}
      </Button>
    </div>
  );
}

/**
 * Kind, reference number (when `onReferenceNo` is given) and file of a statutory document. The file's type and size
 * are checked as soon as it is picked; `onFile` gets the file and why it is refused, or null.
 */
function DocumentPicker({
  kind,
  onKind,
  referenceNo,
  onReferenceNo,
  onFile,
  problem,
  disabled,
  inputRef,
  fileHint,
}: {
  kind: StatutoryDocumentKind;
  onKind: (kind: StatutoryDocumentKind) => void;
  referenceNo?: string;
  onReferenceNo?: (referenceNo: string) => void;
  onFile: (file: File | null, problem: string | null) => void;
  problem: string | null;
  disabled: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  fileHint: string;
}) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <Select value={kind} onChange={(e) => onKind(e.target.value as StatutoryDocumentKind)} disabled={disabled}>
            {STATUTORY_DOCUMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {STATUTORY_DOCUMENT_KIND_NAMES[k]}
              </option>
            ))}
          </Select>
        </Field>
        {onReferenceNo && (
          <Field label="Reference no.">
            <Input value={referenceNo ?? ""} onChange={(e) => onReferenceNo(e.target.value)} disabled={disabled} placeholder="Inward or acknowledgement number" />
          </Field>
        )}
        <Field label="File" hint={fileHint}>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            disabled={disabled}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-line file:bg-white file:px-3 file:py-2 file:text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              onFile(f, f ? documentProblem(f) : null);
            }}
          />
        </Field>
      </div>
      {problem && <ErrorNote compact error={problem} />}
    </>
  );
}
