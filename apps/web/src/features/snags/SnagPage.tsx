import { SNAG_RESOLUTION_NAMES, SNAG_RESOLUTIONS, type SnagEventKind, type SnagPhotoStage, type SnagResolution } from "@pmis/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Check, ChevronLeft, CircleCheckBig, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Page } from "@/components/Page";
import { PhotoViewer } from "@/components/media/PhotoViewer";
import { PhotoPicker } from "@/components/media/PhotoPicker";
import { Modal, useToast } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader, ErrorNote, Field, PageLoading, Segmented, Select } from "@/components/ui";
import { CommentsPanel } from "@/features/collaboration/CommentsPanel";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { SnagFormModal } from "./SnagFormModal";
import { snagPhotoUrl, SnagStatusBadge, uploadSnagPhotos, useSnagOptions, useSnagRefresh } from "./snag-ui";
import type { SnagDetail } from "./types";

const HAPPENED: Record<SnagEventKind, string> = {
  raised: "Raised",
  edited: "Changed",
  assigned: "Assignee changed to",
  resolved: "Marked fixed",
  checker_changed: "Check given to",
  closed: "Checked and closed",
  sent_back: "Sent back",
  reopened: "Reopened",
};

const textarea = "w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100";

/** One snag: the defect beside its fix, what happened to it, and the next step the caller may take. */
export function SnagPage() {
  const projectId = useProjectId();
  const { snagId } = useParams({ strict: false }) as { snagId: string };
  const L = useLabels();
  const toast = useToast();
  const navigate = useNavigate();
  const refresh = useSnagRefresh(projectId);
  const snag = useQuery({ queryKey: ["snag", projectId, snagId], queryFn: () => api.get<SnagDetail>(`/projects/${projectId}/snags/${snagId}`) });
  const [dialog, setDialog] = useState<"edit" | "resolve" | "close" | "send-back" | "checker" | "delete" | null>(null);
  const done = () => setDialog(null);

  const remove = useMutation({
    mutationFn: () => api.del(`/projects/${projectId}/snags/${snagId}`),
    onSuccess: async () => {
      toast("ok", `${L("snag")} deleted`);
      await navigate({ to: "/projects/$projectId/snags", params: { projectId } });
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  if (snag.isLoading) return <PageLoading />;
  if (snag.error) return <ErrorNote error={snag.error} />;
  const s = snag.data!;
  const { rights } = s;

  return (
    <Page
      title={s.title}
      titleAside={<SnagStatusBadge status={s.status} overdue={s.overdue} />}
      subtitle={`${s.code} at ${s.locationName}${s.spot ? `, ${s.spot}` : ""}`}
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
          {rights.sendBack && (
            <Button onClick={() => setDialog("send-back")}>
              <RotateCcw className="size-4" /> {s.status === "closed" ? "Reopen" : "Send back"}
            </Button>
          )}
          {rights.resolve && (
            <Button variant="primary" onClick={() => setDialog("resolve")}>
              <Check className="size-4" /> Mark fixed
            </Button>
          )}
          {rights.close && (
            <Button variant="primary" onClick={() => setDialog("close")}>
              <CircleCheckBig className="size-4" /> Close
            </Button>
          )}
        </>
      }
    >
      <Link to="/projects/$projectId/snags" params={{ projectId }} className="inline-flex items-center gap-1 text-sm text-brand-600 hover:underline">
        <ChevronLeft className="size-4" /> All {inSentence(L("snag", "many"))}
      </Link>

      {s.status === "resolved" && !rights.close && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800">
          Waiting to be checked. Someone other than {s.resolvedBy?.name ?? "the person who recorded the fix"} closes it.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Photos snag={s} stage="before" title="The defect" canAdd={rights.edit && s.status === "open"} />
        <Photos snag={s} stage="after" title="The fix" canAdd={rights.resolve} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Details" />
          <CardBody className="pt-2">
            <dl className="grid grid-cols-[11rem_1fr] gap-x-4 gap-y-2.5 text-sm">
              <Fact name="Description">{s.description ?? "-"}</Fact>
              <Fact name={L("location")}>{s.locationName}</Fact>
              <Fact name="Exact spot">{s.spot ?? "-"}</Fact>
              <Fact name="To be fixed by">{s.party?.name ?? "-"}</Fact>
              <Fact name="Assignee">{s.assignee?.name ?? "-"}</Fact>
              <Fact name="Expected closure">{formatDate(s.dueDate)}</Fact>
              <Fact name="Raised by">
                {s.createdBy?.name ?? "-"}, {formatDate(s.createdAt)}
                {s.raisedFor === "customer" ? `, for the ${inSentence(L("customer"))}` : ""}
              </Fact>
              {s.boqItem && (
                <Fact name={L("boq_item")}>
                  {s.boqItem.code} {s.boqItem.name}
                </Fact>
              )}
              {s.resolution && <Fact name="Resolution">{SNAG_RESOLUTION_NAMES[s.resolution]}</Fact>}
              {s.resolutionRemarks && <Fact name="Resolution remarks">{s.resolutionRemarks}</Fact>}
              {s.status === "resolved" && (
                <Fact name="To be checked by">
                  {s.checker?.name ?? "No one yet"}
                  {rights.changeChecker && (
                    <button type="button" onClick={() => setDialog("checker")} className="ml-2 font-medium text-brand-600 hover:underline">
                      Change
                    </button>
                  )}
                </Fact>
              )}
              {s.closedBy && (
                <Fact name="Closed by">
                  {s.closedBy.name}, {formatDate(s.closedAt)}
                </Fact>
              )}
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="History" />
          <CardBody className="pt-2">
            <ol aria-label="History" className="space-y-4 border-l border-line pl-5 text-sm">
              {s.events.map((e) => (
                <li key={e.id}>
                  <p className="font-medium">
                    {HAPPENED[e.kind]}
                    {(e.kind === "assigned" || e.kind === "checker_changed") && e.note ? ` ${e.note}` : ""}
                  </p>
                  <p className="text-[0.8125rem] text-muted">
                    {e.actorName ?? "-"}, {formatDate(e.createdAt)}
                  </p>
                  {e.kind !== "assigned" && e.kind !== "checker_changed" && e.note && <p className="mt-1">{e.note}</p>}
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      </div>

      <CommentsPanel projectId={projectId} entityType="snag" entityId={s.id} className="max-w-3xl" />

      {dialog === "edit" && <SnagFormModal projectId={projectId} snag={s} onClose={done} onSaved={done} />}
      {dialog === "resolve" && <ResolveModal projectId={projectId} snag={s} onClose={done} />}
      {(dialog === "close" || dialog === "send-back") && <DecideModal projectId={projectId} snag={s} action={dialog} onClose={done} />}
      {dialog === "checker" && <CheckerModal projectId={projectId} snag={s} onClose={done} />}
      {dialog === "delete" && (
        <Modal
          open
          onClose={done}
          title={`Delete ${s.code}?`}
          subtitle={`Its photos, ${inSentence(L("comment", "many"))} and history go with it. This cannot be undone.`}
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
          <p className="text-sm">{s.title}</p>
        </Modal>
      )}
    </Page>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{name}</dt>
      <dd className="whitespace-pre-line">{children}</dd>
    </>
  );
}

/** The photos of one side, opened full screen, with adding more while that is allowed. */
function Photos({ snag, stage, title, canAdd }: { snag: SnagDetail; stage: SnagPhotoStage; title: string; canAdd: boolean }) {
  const projectId = useProjectId();
  const toast = useToast();
  const refresh = useSnagRefresh(projectId);
  const [viewing, setViewing] = useState<number | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const photos = snag.photos[stage];
  const add = useMutation({
    mutationFn: (picked: File[]) => uploadSnagPhotos(projectId, snag.id, stage, picked),
    onSuccess: async (r) => {
      if (r.errors.length) toast("error", r.errors.join("; "));
      else toast("ok", r.ready === 1 ? "Photo added" : `${r.ready} photos added`);
      setFiles([]);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody className="space-y-4 pt-2">
        {photos.length ? (
          <ul className="flex flex-wrap gap-3">
            {photos.map((p, i) => (
              <li key={p.id}>
                <button type="button" onClick={() => setViewing(i)} aria-label={`View ${p.fileName}`} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-brand-500">
                  <img src={snagPhotoUrl(projectId, snag.id, p.id, "thumb")} alt={p.fileName} loading="lazy" className="h-32 w-44 rounded-lg object-cover" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No photos yet.</p>
        )}
        {canAdd && (
          <div className="flex flex-wrap items-center gap-3">
            <PhotoPicker files={files} onChange={setFiles} label={`Add photos: ${title}`} />
            {files.length > 0 && (
              <Button size="sm" variant="primary" loading={add.isPending} onClick={() => add.mutate(files)}>
                Upload
              </Button>
            )}
          </div>
        )}
      </CardBody>
      {viewing !== null && (
        <PhotoViewer
          projectId={projectId}
          photos={photos.map((p) => ({ ...p, caption: `${snag.code} ${snag.title}` }))}
          index={viewing}
          onClose={() => setViewing(null)}
          urlOf={(mediaId, variant) => snagPhotoUrl(projectId, snag.id, mediaId, variant)}
        />
      )}
    </Card>
  );
}

/** Marking fixed: the proof photo and what was done, or why it is not a defect. */
function ResolveModal({ projectId, snag, onClose }: { projectId: string; snag: SnagDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useSnagRefresh(projectId);
  const [resolution, setResolution] = useState<SnagResolution>("fixed");
  const [remarks, setRemarks] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  // Photos added since the last send back count as proof too.
  const lastBack = snag.events.filter((e) => e.kind === "sent_back" || e.kind === "reopened").at(-1)?.createdAt ?? "";
  const hasProof = snag.photos.after.some((p) => p.createdAt > lastBack);
  const save = useMutation({
    mutationFn: async () => {
      if (files.length) {
        const r = await uploadSnagPhotos(projectId, snag.id, "after", files);
        setFiles([]);
        if (r.errors.length) throw new Error(r.errors.join("; "));
      }
      return api.post(`/projects/${projectId}/snags/${snag.id}/resolve`, { resolution, remarks: remarks.trim() });
    },
    onSuccess: async () => {
      toast("ok", "Sent to be checked");
      await refresh();
      onClose();
    },
    onError: async (e) => {
      toast("error", e.message);
      await refresh();
    },
  });
  const needsPhoto = resolution === "fixed" && !hasProof && !files.length;
  return (
    <Modal
      open
      onClose={onClose}
      title={`Mark ${snag.code} fixed`}
      subtitle="Someone else then checks it and closes it."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={needsPhoto || remarks.trim().length < 3} onClick={() => save.mutate()}>
            Submit
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Segmented value={resolution} onChange={setResolution} options={SNAG_RESOLUTIONS.map((r) => ({ value: r, label: SNAG_RESOLUTION_NAMES[r] }))} />
        <div>
          <p className="mb-1.5 text-sm font-medium">Photo of the fix{resolution === "fixed" ? "" : " (optional)"}</p>
          <PhotoPicker files={files} onChange={setFiles} label="Photo of the fix" />
          {needsPhoto && <p className="mt-1 text-[0.8125rem] text-muted">A photo is needed to mark it fixed.</p>}
        </div>
        <Field label="Remarks" hint={snag.overdue ? "It is past its expected date: say why it is late" : resolution === "fixed" ? "What was done" : "Why it is not a defect"}>
          <textarea className={textarea} rows={3} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/** The checker's decision: close, or back to open with what still needs doing. */
function DecideModal({ projectId, snag, action, onClose }: { projectId: string; snag: SnagDetail; action: "close" | "send-back"; onClose: () => void }) {
  const toast = useToast();
  const refresh = useSnagRefresh(projectId);
  const [note, setNote] = useState("");
  const closing = action === "close";
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/snags/${snag.id}/${action}`, { note: note.trim() || undefined }),
    onSuccess: async () => {
      toast("ok", closing ? `${snag.code} closed` : `${snag.code} is open again`);
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const verb = closing ? "Close" : snag.status === "closed" ? "Reopen" : "Send back";
  return (
    <Modal
      open
      onClose={onClose}
      title={`${verb} ${snag.code}`}
      subtitle={closing ? "You have checked the fix and accept it." : "It goes back to open, and the assignee is told."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!closing && note.trim().length < 3} onClick={() => save.mutate()}>
            {verb}
          </Button>
        </>
      }
    >
      <Field label={closing ? "Note (optional)" : "What still needs doing"}>
        <textarea className={textarea} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}

/** Gives the check of a fix to someone else who may close it; never the person who recorded the fix. */
function CheckerModal({ projectId, snag, onClose }: { projectId: string; snag: SnagDetail; onClose: () => void }) {
  const toast = useToast();
  const L = useLabels();
  const refresh = useSnagRefresh(projectId);
  const options = useSnagOptions(projectId);
  const [checkerId, setChecker] = useState(snag.checker?.id ?? "");
  const people = (options.data?.checkers ?? []).filter((p) => p.id !== snag.resolvedBy?.id);
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/snags/${snag.id}/checker`, { checkerId }),
    onSuccess: async () => {
      toast("ok", `${snag.code} goes to ${people.find((p) => p.id === checkerId)?.name ?? "them"} to check`);
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Who checks ${snag.code}`}
      subtitle={`They get the ${inSentence(L("task"))} to check the fix and are told.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!checkerId || checkerId === snag.checker?.id} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      {options.error && <ErrorNote error={options.error} />}
      <Field label="Checker">
        <Select value={checkerId} onChange={(e) => setChecker(e.target.value)}>
          <option value="">Choose someone</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
    </Modal>
  );
}
