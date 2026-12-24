import { DESIGN_STATUSES, type DesignStatus, designExtension, designStageName, designStatusName, inSentence } from "@pmis/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Box, ChevronDown, ChevronRight, Download, Lock, LockOpen, PencilRuler, Plus, Trash2, Upload } from "lucide-react";
import { Fragment, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, EmptyState, ErrorNote, Field, Input, PageLoading, Select } from "@/components/ui";
import { useProjectId } from "@/features/project/useProject";
import { usePlans } from "@/features/space/hooks/useSpace";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import { BUILD_LABEL, BuildFromDrawing, useBuildFromDrawing } from "./BuildFromDrawing";
import { FolderModal, UploadModal } from "./design-modals";
import { DesignStatusBadge, designContentUrl, designDerivedUrl, useDesignRefresh } from "./design-ui";
import { formatBytes } from "@/lib/format";
import type { DesignFile, DesignFolder, DesignOverview } from "./types";

const textarea = "w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100";

/** The project's design files in folder tabs, with versions and review status, ending in a freeze (domain model 16). */
export function DesignPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const toast = useToast();
  const navigate = useNavigate();
  const refresh = useDesignRefresh(projectId);
  const design = useQuery({ queryKey: ["design", projectId], queryFn: () => api.get<DesignOverview>(`/projects/${projectId}/design`) });
  const [tabId, setTab] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"upload" | "folder" | "subfolder" | "rename" | "freeze" | "reopen" | "delete-folder" | null>(null);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [by, setBy] = useState("");
  const [status, setStatus] = useState<DesignStatus | "">("");
  const [on, setOn] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [showHistory, setShowHistory] = useState(false);
  const [building, setBuilding] = useState(false);
  const { canBuild, model } = useBuildFromDrawing(projectId);
  // Which drawings the 3D view draws; only a stacked project has levels to draw them on.
  const plans = usePlans(projectId, model?.space.kind === "stack");
  const placed = plans.data ? new Set(plans.data.placements.map((p) => p.fileId)) : null;

  const removeFolder = useMutation({
    mutationFn: (id: string) => api.del(`/projects/${projectId}/design/folders/${id}`),
    onSuccess: async () => {
      toast("ok", "Folder deleted");
      setTab(null);
      setDialog(null);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  if (design.isLoading) return <PageLoading />;
  if (design.error) return <ErrorNote error={design.error} />;
  const { stage, folders, files, rights, counts } = design.data!;
  const tabs = folders.filter((f) => !f.parentId);
  const tab = tabs.find((t) => t.id === tabId) ?? tabs[0] ?? null;
  const subFolders = tab ? folders.filter((f) => f.parentId === tab.id) : [];
  const inTab = (f: DesignFile) => !!tab && (f.folderId === tab.id || subFolders.some((s) => s.id === f.folderId));
  const countOf = (t: DesignFolder) => files.filter((f) => f.folderId === t.id || folders.some((s) => s.parentId === t.id && s.id === f.folderId)).length;

  const types = [...new Set(files.map((f) => f.fileType).filter((t): t is string => !!t))].sort();
  const people = [...new Map(files.flatMap((f) => (f.latest.uploadedBy ? [[f.latest.uploadedBy.id, f.latest.uploadedBy.name] as const] : [])).entries())];
  const term = search.trim().toLowerCase();
  const filtering = Boolean(term || type || by || status || on);
  const shown = files.filter(
    (f) =>
      inTab(f) &&
      (!term || `${f.name} ${f.code} ${f.latest.fileName}`.toLowerCase().includes(term)) &&
      (!type || f.fileType === type) &&
      (!by || f.latest.uploadedBy?.id === by) &&
      (!status || f.status === status) &&
      // The day as the table shows it, in the reader's own time zone (en-CA writes it year-month-day).
      (!on || new Date(f.latest.uploadedAt).toLocaleDateString("en-CA") === on),
  );
  const groups = tab ? [{ folder: tab, files: shown.filter((f) => f.folderId === tab.id) }, ...subFolders.map((s) => ({ folder: s, files: shown.filter((f) => f.folderId === s.id) }))] : [];
  const frozen = stage.status === "frozen";

  return (
    <Page
      title={L("design")}
      titleAside={
        <span className="inline-flex items-center gap-2">
          <Badge tone={frozen ? "ok" : stage.status === "pending" ? "neutral" : "brand"}>
            {frozen && <Lock className="size-3.5" />}
            {designStageName(stage.status, L)}
          </Badge>
          {stage.history.length > 0 && (
            <button type="button" className="text-[0.8125rem] text-brand-600 hover:underline" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>
              History
            </button>
          )}
        </span>
      }
      subtitle="Drawings and specifications, their versions and who approved them"
      actions={
        <>
          {rights.freeze && (
            <Button onClick={() => setDialog("freeze")} disabled={Boolean(stage.blockedBecause)} title={stage.blockedBecause ?? undefined}>
              <Lock className="size-4" /> Freeze {inSentence(L("design"))}
            </Button>
          )}
          {rights.reopen && (
            <Button onClick={() => setDialog("reopen")}>
              <LockOpen className="size-4" /> Reopen {inSentence(L("design"))}
            </Button>
          )}
          {rights.upload && tab && (
            <Button variant="primary" onClick={() => setDialog("upload")}>
              <Upload className="size-4" /> Upload file
            </Button>
          )}
        </>
      }
    >
      {showHistory && (
        <Card>
          <CardBody className="pt-5">
            <ol aria-label={`${L("design")} status history`} className="space-y-3 border-l border-line pl-5 text-sm">
              {stage.history.map((h, i) => (
                <li key={i}>
                  <p className="font-medium">{h.kind === "frozen" ? designStageName("frozen", L) : `${L("design")} reopened`}</p>
                  <p className="text-[0.8125rem] text-muted">
                    {h.by ?? "-"}, {formatDate(h.at)}
                  </p>
                  {h.note && <p className="mt-1">{h.note}</p>}
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      )}
      {frozen && (
        <p role="status" className="rounded-xl border border-green-200 bg-green-50 px-5 py-3 text-sm text-green-800">
          Frozen by {stage.frozenBy?.name ?? "-"} on {formatDate(stage.frozenAt)}. Nothing can be uploaded, decided or moved until it is reopened.
        </p>
      )}
      {!frozen && files.length > 0 && stage.blockedBecause && rights.freeze && <p className="text-[0.8125rem] text-muted">Cannot freeze yet: {stage.blockedBecause}.</p>}

      {canBuild && files.some(isReadyDrawing) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-5 py-3">
          <p className="min-w-52 flex-1 text-sm">
            <span className="font-medium">See your drawings in the 3D view.</span> Build the model from them, with no coordinates to type. To place one drawing by hand, open it.
          </p>
          <Button variant="primary" onClick={() => setBuilding(true)}>
            <Box className="size-4" /> {BUILD_LABEL}
          </Button>
        </div>
      )}

      <Card>
        <CardBody className="space-y-4 pt-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3" role="tablist" aria-label="Folders">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab?.id === t.id}
                onClick={() => setTab(t.id)}
                className={cn("rounded-lg px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500", tab?.id === t.id ? "bg-brand-50 text-brand-700" : "text-muted hover:bg-slate-50")}
              >
                {t.name} <span className="ml-1 text-[0.8125rem] font-normal">({countOf(t)})</span>
              </button>
            ))}
            {rights.folders && (
              <button type="button" aria-label="Add folder" title="Add folder" onClick={() => setDialog("folder")} className="grid size-8 place-items-center rounded-lg border border-dashed border-brand-200 text-brand-600 hover:bg-brand-50">
                <Plus className="size-4" />
              </button>
            )}
          </div>

          {!tab ? (
            <EmptyState icon={PencilRuler} title="No folders yet" body="Add a folder for each kind of file, then upload into it." action={rights.folders ? <Button variant="primary" onClick={() => setDialog("folder")}>Add folder</Button> : undefined} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Input type="search" aria-label="Search" placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-56" />
                <div className="w-40">
                  <Select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="">Every type</option>
                    {types.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-44">
                  <Select aria-label="Uploaded by" value={by} onChange={(e) => setBy(e.target.value)}>
                    <option value="">Anyone</option>
                    {people.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-44">
                  <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as DesignStatus | "")}>
                    <option value="">Every status</option>
                    {DESIGN_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {designStatusName(s, L)} ({counts[s]})
                      </option>
                    ))}
                  </Select>
                </div>
                <Input type="date" aria-label="Uploaded on" value={on} onChange={(e) => setOn(e.target.value)} className="w-44" />
                {filtering && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setSearch("");
                      setType("");
                      setBy("");
                      setStatus("");
                      setOn("");
                    }}
                  >
                    Clear
                  </Button>
                )}
                {rights.folders && (
                  <span className="ml-auto flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setDialog("subfolder")}>
                      <Plus className="size-4" /> Sub-folder
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDialog("rename")}>
                      Rename
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete folder ${tab.name}`} onClick={() => setDialog("delete-folder")}>
                      <Trash2 className="size-4" />
                    </Button>
                  </span>
                )}
              </div>

              {files.filter(inTab).length === 0 ? (
                <EmptyState icon={PencilRuler} title={`No files in ${tab.name}`} body="Upload a drawing or a document. It starts as a draft, and someone else reviews it." action={rights.upload ? <Button variant="primary" onClick={() => setDialog("upload")}>Upload file</Button> : undefined} />
              ) : shown.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted">No files match these filters.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Name of file</th>
                        <th className="px-4 py-2.5 font-medium">Type</th>
                        <th className="px-4 py-2.5 font-medium">Uploaded by</th>
                        <th className="px-4 py-2.5 font-medium">Uploaded on</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 font-medium">Size</th>
                        {placed && <th className="px-4 py-2.5 font-medium">3D view</th>}
                        <th className="px-4 py-2.5 font-medium">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map(({ folder, files: list }) => (
                        <Fragment key={folder.id}>
                          {folder.parentId && (
                            <tr className="border-t border-line bg-slate-50/70">
                              <td colSpan={placed ? 8 : 7} className="px-4 py-2">
                                <button
                                  type="button"
                                  aria-expanded={!closed.has(folder.id)}
                                  onClick={() => setClosed((c) => (c.has(folder.id) ? new Set([...c].filter((x) => x !== folder.id)) : new Set(c).add(folder.id)))}
                                  className="inline-flex items-center gap-1.5 font-medium"
                                >
                                  {closed.has(folder.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                                  {folder.name} <span className="font-normal text-muted">({list.length})</span>
                                </button>
                              </td>
                            </tr>
                          )}
                          {!closed.has(folder.id) && list.map((f) => <FileRows key={f.id} projectId={projectId} file={f} placed={placed} />)}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>

      {building && <BuildFromDrawing projectId={projectId} onClose={() => setBuilding(false)} />}
      {dialog === "upload" && <UploadModal projectId={projectId} folders={folders} folderId={tab?.id} onClose={() => setDialog(null)} onDone={(f) => { setDialog(null); void navigate({ to: "/projects/$projectId/design/$fileId", params: { projectId, fileId: f.id } }); }} />}
      {dialog === "folder" && <FolderModal projectId={projectId} onClose={() => setDialog(null)} onDone={(f) => { setDialog(null); setTab(f.id); }} />}
      {dialog === "subfolder" && tab && <FolderModal projectId={projectId} parent={tab} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
      {dialog === "rename" && tab && <FolderModal projectId={projectId} folder={tab} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
      {dialog === "delete-folder" && tab && (
        <Modal
          open
          onClose={() => setDialog(null)}
          title={`Delete ${tab.name}?`}
          subtitle="Only an empty folder can be deleted."
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button variant="danger" loading={removeFolder.isPending} onClick={() => removeFolder.mutate(tab.id)}>
                Delete
              </Button>
            </>
          }
        >
          <p className="text-sm">{subFolders.length ? `It has ${subFolders.length} sub-folder${subFolders.length === 1 ? "" : "s"}, which must be empty and deleted first.` : "Nothing in it will be lost."}</p>
        </Modal>
      )}
      {(dialog === "freeze" || dialog === "reopen") && <FreezeModal projectId={projectId} action={dialog} onClose={() => setDialog(null)} />}
    </Page>
  );
}

/** A DWG or DXF whose drawing is prepared: the only files the 3D view can draw. */
function isReadyDrawing(f: DesignFile) {
  const ext = designExtension(f.latest.fileName);
  return (ext === "dwg" || ext === "dxf") && f.latest.derivation?.status === "ready";
}

/** One file's row, and under it the earlier versions when the version badge is opened. */
function FileRows({ projectId, file: f, placed }: { projectId: string; file: DesignFile; placed: ReadonlySet<string> | null }) {
  const [open, setOpen] = useState(false);
  const earlier = f.versions.filter((v) => v.id !== f.latest.id);
  return (
    <>
      <tr className="border-t border-line hover:bg-slate-50/60">
        <td className="px-4 py-2.5">
          <div className="flex items-center gap-3">
            {f.latest.derivation?.hasThumbnail && (
              <img src={designDerivedUrl(projectId, f.id, f.latest.id, "thumbnail")} alt="" loading="lazy" className="size-10 shrink-0 rounded border border-line bg-white object-contain" />
            )}
            <div>
              <Link to="/projects/$projectId/design/$fileId" params={{ projectId, fileId: f.id }} className="font-medium text-brand-600 hover:underline">
                {f.name}
              </Link>
              <p className="text-[0.8125rem] text-muted">{f.code}</p>
            </div>
          </div>
        </td>
        <td className="px-4 py-2.5">{f.fileType ? <Badge>{f.fileType}</Badge> : "-"}</td>
        <td className="px-4 py-2.5">{f.latest.uploadedBy?.name ?? "-"}</td>
        <td className="whitespace-nowrap px-4 py-2.5">{formatDate(f.latest.uploadedAt)}</td>
        <td className="px-4 py-2.5">
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-expanded={open}
              aria-label={`Version ${f.latest.version} of ${f.name}${earlier.length ? ", show previous versions" : ""}`}
              disabled={!earlier.length}
              onClick={() => setOpen(!open)}
              className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[0.8125rem] font-medium text-slate-700 enabled:hover:bg-slate-200"
            >
              V{f.latest.version}
            </button>
            <DesignStatusBadge status={f.status} />
          </span>
        </td>
        <td className="whitespace-nowrap px-4 py-2.5">{formatBytes(f.latest.sizeBytes)}</td>
        {placed && <td className="whitespace-nowrap px-4 py-2.5">{placed.has(f.id) ? <Badge tone="ok">In 3D</Badge> : isReadyDrawing(f) ? <span className="text-muted">Not placed</span> : "-"}</td>}
        <td className="px-4 py-2.5 text-right">
          <a href={designContentUrl(projectId, f.id, f.latest.id, true)} aria-label={`Download ${f.name}`} className="inline-grid size-8 place-items-center rounded-lg text-muted hover:bg-slate-100 hover:text-ink">
            <Download className="size-4" />
          </a>
        </td>
      </tr>
      {open && (
        <tr className="bg-slate-50/60">
          <td colSpan={placed ? 8 : 7} className="px-4 py-3">
            <p className="mb-2 text-[0.8125rem] font-medium text-muted">Previous versions</p>
            <ul className="space-y-1.5 text-[0.8125rem]">
              {earlier.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3">
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium">V{v.version}</span>
                  <DesignStatusBadge status={v.status} />
                  <span>
                    {v.uploadedBy?.name ?? "-"}, {formatDate(v.uploadedAt)}
                  </span>
                  <span className="text-muted">{formatBytes(v.sizeBytes)}</span>
                  <a href={designContentUrl(projectId, f.id, v.id, true)} className="text-brand-600 hover:underline">
                    Download
                  </a>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

/** Freezing, with an optional note; reopening, with the reason. */
function FreezeModal({ projectId, action, onClose }: { projectId: string; action: "freeze" | "reopen"; onClose: () => void }) {
  const toast = useToast();
  const L = useLabels();
  const refresh = useDesignRefresh(projectId);
  const [note, setNote] = useState("");
  const freezing = action === "freeze";
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/design/${action}`, { note: note.trim() || undefined }),
    onSuccess: async () => {
      toast("ok", freezing ? designStageName("frozen", L) : `${L("design")} reopened`);
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={freezing ? `Freeze the ${inSentence(L("design"))}?` : `Reopen the ${inSentence(L("design"))}?`}
      subtitle={freezing ? "Every file is approved. Nothing can be uploaded, decided or moved until it is reopened." : "Files can be changed again. The freeze stays in the history."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!freezing && note.trim().length < 3} onClick={() => save.mutate()}>
            {freezing ? "Freeze" : "Reopen"}
          </Button>
        </>
      }
    >
      <Field label={freezing ? "Note (optional)" : "Why is it reopened"}>
        <textarea className={textarea} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}
