import { DESIGN_FILE_TYPE_SUGGESTIONS, type DesignEventKind, designExtension } from "@pmis/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Check, ChevronLeft, Download, FileQuestion, Pencil, ShieldX, ThumbsDown, Trash2, Upload } from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader, ErrorNote, Field, Input, PageLoading, Select } from "@/components/ui";
import { CommentsPanel } from "@/features/collaboration/CommentsPanel";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { FolderOptions, UploadModal } from "./design-modals";
import { DesignStatusBadge, designContentUrl, formatBytes, useDesignRefresh } from "./design-ui";
import type { DesignFileDetail, DesignOverview, DesignVersion } from "./types";

const HAPPENED: Record<DesignEventKind, string> = {
  uploaded: "Uploaded",
  new_version: "New version uploaded",
  reviewed: "Marked reviewed",
  approved: "Approved",
  rejected: "Rejected",
  client_rejected: "Rejected by the customer",
  edited: "Details changed",
};

const DxfViewerPane = lazy(() => import("./DxfViewerPane"));

const textarea = "w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100";

type Dialog = "upload" | "edit" | "delete" | "review" | "approve" | "reject" | "client-reject" | null;

/** One design file: the version shown, the next decision the caller may take, what happened, and the thread. */
export function DesignFilePage() {
  const projectId = useProjectId();
  const { fileId } = useParams({ strict: false }) as { fileId: string };
  const toast = useToast();
  const navigate = useNavigate();
  const refresh = useDesignRefresh(projectId);
  const file = useQuery({ queryKey: ["design-file", projectId, fileId], queryFn: () => api.get<DesignFileDetail>(`/projects/${projectId}/design/files/${fileId}`) });
  const overview = useQuery({ queryKey: ["design", projectId], queryFn: () => api.get<DesignOverview>(`/projects/${projectId}/design`) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const done = () => setDialog(null);

  const remove = useMutation({
    mutationFn: () => api.del(`/projects/${projectId}/design/files/${fileId}`),
    onSuccess: async () => {
      toast("ok", "File deleted");
      await navigate({ to: "/projects/$projectId/design", params: { projectId } });
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  if (file.isLoading) return <PageLoading />;
  if (file.error) return <ErrorNote error={file.error} />;
  const f = file.data!;
  const { rights } = f;
  const shown = f.versions.find((v) => v.id === picked) ?? f.latest;
  const folders = overview.data?.folders ?? [];

  return (
    <Page
      title={f.name}
      titleAside={
        <span className="inline-flex items-center gap-2">
          <DesignStatusBadge status={f.status} />
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[0.8125rem] font-medium">V{f.latest.version}</span>
        </span>
      }
      subtitle={`${f.code} in ${f.folderName}${f.fileType ? `, ${f.fileType}` : ""}`}
      actions={
        <>
          {rights.delete && (
            <Button variant="ghost" onClick={() => setDialog("delete")}>
              <Trash2 className="size-4" /> Delete
            </Button>
          )}
          {rights.edit && (
            <Button onClick={() => setDialog("edit")}>
              <Pencil className="size-4" /> Change
            </Button>
          )}
          {rights.newVersion && (
            <Button onClick={() => setDialog("upload")}>
              <Upload className="size-4" /> New version
            </Button>
          )}
          {rights.clientReject && (
            <Button onClick={() => setDialog("client-reject")}>
              <ShieldX className="size-4" /> Customer rejected
            </Button>
          )}
          {rights.review && (
            <Button onClick={() => setDialog("review")}>
              <Check className="size-4" /> Mark reviewed
            </Button>
          )}
          {rights.reject && (
            <Button onClick={() => setDialog("reject")}>
              <ThumbsDown className="size-4" /> Reject
            </Button>
          )}
          {rights.approve && (
            <Button variant="primary" onClick={() => setDialog("approve")}>
              <Check className="size-4" /> Approve
            </Button>
          )}
        </>
      }
    >
      <Link to="/projects/$projectId/design" params={{ projectId }} className="inline-flex items-center gap-1 text-sm text-brand-600 hover:underline">
        <ChevronLeft className="size-4" /> All design files
      </Link>

      {f.latest.uploadedBy && (f.status === "draft" || f.status === "reviewed") && !rights.approve && !rights.reject && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800">
          Waiting for review. Someone other than {f.latest.uploadedBy.name}, who uploaded it, approves or rejects it.
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
        <Card>
          <CardHeader
            title={`Version ${shown.version}`}
            actions={
              <a href={designContentUrl(projectId, f.id, shown.id, true)} className="inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline">
                <Download className="size-4" /> Download
              </a>
            }
          />
          <CardBody className="pt-2">
            <Viewer projectId={projectId} fileId={f.id} version={shown} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Versions" />
          <CardBody className="pt-2">
            <ul aria-label="Versions" className="space-y-2">
              {f.versions.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    aria-pressed={v.id === shown.id}
                    onClick={() => setPicked(v.id)}
                    className={cn("w-full rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-brand-500", v.id === shown.id ? "border-brand-500 bg-brand-50" : "border-line hover:bg-slate-50")}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium">V{v.version}</span>
                      <DesignStatusBadge status={v.status} />
                    </span>
                    <span className="mt-1 block text-[0.8125rem] text-muted">
                      {v.uploadedBy?.name ?? "-"}, {formatDate(v.uploadedAt)}, {formatBytes(v.sizeBytes)}
                    </span>
                    {v.note && <span className="mt-1 block text-[0.8125rem]">{v.note}</span>}
                    {v.decisionNote && <span className="mt-1 block text-[0.8125rem] text-muted">{v.decisionNote}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" />
          <CardBody className="pt-2">
            <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2.5 text-sm">
              <Fact name="File">{shown.fileName}</Fact>
              <Fact name="Folder">{f.folderName}</Fact>
              <Fact name="Type">{f.fileType ?? "-"}</Fact>
              <Fact name="Uploaded by">
                {shown.uploadedBy?.name ?? "-"}, {formatDate(shown.uploadedAt)}
              </Fact>
              {shown.reviewedBy && (
                <Fact name="Reviewed by">
                  {shown.reviewedBy.name}, {formatDate(shown.reviewedAt)}
                </Fact>
              )}
              {shown.decidedBy && (
                <Fact name="Decided by">
                  {shown.decidedBy.name}, {formatDate(shown.decidedAt)}
                </Fact>
              )}
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="History" />
          <CardBody className="pt-2">
            <ol aria-label="History" className="space-y-4 border-l border-line pl-5 text-sm">
              {f.events.map((e) => (
                <li key={e.id}>
                  <p className="font-medium">
                    {HAPPENED[e.kind]} <span className="font-normal text-muted">(V{e.version})</span>
                  </p>
                  <p className="text-[0.8125rem] text-muted">
                    {e.actorName ?? "-"}, {formatDate(e.createdAt)}
                  </p>
                  {e.note && <p className="mt-1">{e.note}</p>}
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      </div>

      <CommentsPanel projectId={projectId} entityType="design_file" entityId={f.id} className="max-w-3xl" />

      {dialog === "upload" && <UploadModal projectId={projectId} folders={folders} file={f} onClose={done} onDone={() => { done(); setPicked(null); }} />}
      {dialog === "edit" && <EditModal projectId={projectId} file={f} folders={folders} onClose={done} />}
      {(dialog === "review" || dialog === "approve" || dialog === "reject" || dialog === "client-reject") && <DecideModal projectId={projectId} file={f} action={dialog} onClose={done} />}
      {dialog === "delete" && (
        <Modal
          open
          onClose={done}
          title={`Delete ${f.code}?`}
          subtitle="Every version, its comments and its history go with it. This cannot be undone."
          footer={
            <>
              <Button variant="ghost" onClick={done}>
                Cancel
              </Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                Delete
              </Button>
            </>
          }
        >
          <p className="text-sm">{f.name}</p>
        </Modal>
      )}
    </Page>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{name}</dt>
      <dd className="whitespace-pre-line break-words">{children}</dd>
    </>
  );
}

/** The version in the browser when it is a PDF or a photo; otherwise a download, since the browser cannot show it. */
function Viewer({ projectId, fileId, version }: { projectId: string; fileId: string; version: DesignVersion }) {
  const src = designContentUrl(projectId, fileId, version.id);
  if (["dxf", "dwg"].includes(designExtension(version.fileName))) {
    return (
      <Suspense fallback={<p className="py-16 text-center text-sm text-muted">Loading the viewer</p>}>
        <DxfViewerPane key={version.id} dwg={designExtension(version.fileName) === "dwg"} url={src} title={`${version.fileName}, version ${version.version}`} />
      </Suspense>
    );
  }
  if (!version.inline) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-brand-200 px-6 py-16 text-center">
        <FileQuestion className="size-9 text-brand-600" />
        <p className="font-medium">A .{designExtension(version.fileName)} file cannot be shown here. Download it to open it in its own app</p>
        <a href={designContentUrl(projectId, fileId, version.id, true)} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
          <Download className="size-4" /> Download {version.fileName}
        </a>
      </div>
    );
  }
  return version.mimeType === "application/pdf" ? (
    <iframe key={version.id} title={`${version.fileName}, version ${version.version}`} src={src} className="h-[70vh] w-full rounded-lg border border-line" />
  ) : (
    <img key={version.id} src={src} alt={`${version.fileName}, version ${version.version}`} className="max-h-[70vh] w-full rounded-lg border border-line object-contain" />
  );
}

/** Review, approve, reject and the customer's rejection. Rejections need the reason. */
function DecideModal({ projectId, file, action, onClose }: { projectId: string; file: DesignFileDetail; action: "review" | "approve" | "reject" | "client-reject"; onClose: () => void }) {
  const toast = useToast();
  const refresh = useDesignRefresh(projectId);
  const [note, setNote] = useState("");
  const needsReason = action === "reject" || action === "client-reject";
  const copy = {
    review: { title: "Mark as reviewed", done: "Marked reviewed", hint: "It still needs approving.", button: "Mark reviewed" },
    approve: { title: "Approve", done: "Approved", hint: "The uploader is not asked to change anything.", button: "Approve" },
    reject: { title: "Reject", done: "Rejected", hint: "The uploader gets a task to rework it, with your reason.", button: "Reject" },
    "client-reject": { title: "Record the customer's rejection", done: "Customer rejection recorded", hint: "The uploader gets a task to rework it.", button: "Record" },
  }[action];
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/design/files/${file.id}/${action}`, { note: note.trim() || undefined }),
    onSuccess: async () => {
      toast("ok", copy.done);
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`${copy.title}: ${file.code} V${file.latest.version}`}
      subtitle={copy.hint}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={needsReason && note.trim().length < 3} onClick={() => save.mutate()}>
            {copy.button}
          </Button>
        </>
      }
    >
      <Field label={needsReason ? "Reason" : "Note (optional)"}>
        <textarea className={textarea} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}

/** Rename, retype or move to another folder. */
function EditModal({ projectId, file, folders, onClose }: { projectId: string; file: DesignFileDetail; folders: { id: string; name: string; parentId: string | null; position: number }[]; onClose: () => void }) {
  const toast = useToast();
  const refresh = useDesignRefresh(projectId);
  const [name, setName] = useState(file.name);
  const [fileType, setType] = useState(file.fileType ?? "");
  const [folderId, setFolder] = useState(file.folderId);
  const save = useMutation({
    mutationFn: () => api.patch(`/projects/${projectId}/design/files/${file.id}`, { name: name.trim(), fileType: fileType.trim() || null, folderId }),
    onSuccess: async () => {
      toast("ok", "Saved");
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Change ${file.code}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Name">
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Type">
          <Input value={fileType} maxLength={60} list="design-edit-types" onChange={(e) => setType(e.target.value)} />
          <datalist id="design-edit-types">
            {DESIGN_FILE_TYPE_SUGGESTIONS.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Field>
        <Field label="Folder">
          <Select aria-label="Folder" value={folderId} onChange={(e) => setFolder(e.target.value)}>
            <FolderOptions folders={folders} />
          </Select>
        </Field>
      </div>
    </Modal>
  );
}
