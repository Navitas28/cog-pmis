import { DESIGN_FILE_TYPE_SUGGESTIONS } from "@pmis/shared";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, ErrorNote, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { DESIGN_ACCEPT, uploadDesignFile, useDesignRefresh } from "./design-ui";
import { formatBytes } from "@/lib/format";
import type { DesignFileDetail, DesignFolder } from "./types";

const textarea = "w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100";

/** Folders as options: each tab, with its sub-folders under it. */
export function FolderOptions({ folders }: { folders: DesignFolder[] }) {
  const tabs = folders.filter((f) => !f.parentId);
  return (
    <>
      {tabs.map((t) => [
        <option key={t.id} value={t.id}>
          {t.name}
        </option>,
        ...folders
          .filter((f) => f.parentId === t.id)
          .map((f) => (
            <option key={f.id} value={f.id}>
              {t.name} / {f.name}
            </option>
          )),
      ])}
    </>
  );
}

/** Uploads a new file into a folder, or a new version of `file`. */
export function UploadModal({ projectId, folders, folderId, file, onClose, onDone }: { projectId: string; folders: DesignFolder[]; folderId?: string; file?: DesignFileDetail; onClose: () => void; onDone: (f: DesignFileDetail) => void }) {
  const toast = useToast();
  const refresh = useDesignRefresh(projectId);
  const [picked, setPicked] = useState<File | null>(null);
  const [folder, setFolder] = useState(folderId ?? folders.find((f) => !f.parentId)?.id ?? "");
  const [name, setName] = useState("");
  const [fileType, setFileType] = useState(file?.fileType ?? "");
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState(0);
  const save = useMutation({
    mutationFn: () => uploadDesignFile(projectId, picked!, file ? { fileId: file.id, note: note.trim() || null } : { folderId: folder, name: name.trim() || undefined, fileType: fileType.trim() || null, note: note.trim() || null }, setProgress),
    onSuccess: async (saved) => {
      toast("ok", file ? `Version ${saved.latest.version} of ${saved.code} uploaded` : `${saved.code} uploaded`);
      await refresh();
      onDone(saved);
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (picked && (file || folder)) save.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={file ? `New version of ${file.name}` : "Upload a design file"}
      subtitle={file ? `It becomes version ${file.latest.version + 1}, as a draft.` : "It starts as version 1, as a draft."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!picked || (!file && !folder)} onClick={() => save.mutate()}>
            {save.isPending ? `Uploading ${Math.round(progress * 100)}%` : "Upload"}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-5">
        <Field label="File" hint="PDF and photos open in the browser; drawings and models download. Up to 100 MB.">
          <input
            type="file"
            accept={DESIGN_ACCEPT}
            aria-label="File"
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:font-medium file:text-brand-700"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setPicked(f);
              if (f && !name) setName("");
            }}
          />
          {picked && (
            <p className="mt-1 text-[0.8125rem] text-muted">
              {picked.name}, {formatBytes(picked.size)}
            </p>
          )}
        </Field>
        {!file && (
          <>
            <Field label="Folder">
              <Select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder">
                <FolderOptions folders={folders} />
              </Select>
            </Field>
            <Field label="Name" hint="Leave empty to use the file name">
              <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={picked?.name.replace(/\.[^.]+$/, "") ?? ""} />
            </Field>
            <Field label="Type">
              <Input value={fileType} maxLength={60} list="design-file-types" onChange={(e) => setFileType(e.target.value)} />
              <datalist id="design-file-types">
                {DESIGN_FILE_TYPE_SUGGESTIONS.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </Field>
          </>
        )}
        <Field label={file ? "What changed" : "Note (optional)"}>
          <textarea className={textarea} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {save.error && <ErrorNote error={save.error} />}
      </form>
    </Modal>
  );
}

/** Adds a tab, or a sub-folder of `parent`; or renames `folder`. */
export function FolderModal({ projectId, folder, parent, onClose, onDone }: { projectId: string; folder?: DesignFolder; parent?: DesignFolder; onClose: () => void; onDone: (f: DesignFolder) => void }) {
  const toast = useToast();
  const refresh = useDesignRefresh(projectId);
  const [name, setName] = useState(folder?.name ?? "");
  const save = useMutation({
    mutationFn: () => (folder ? api.patch<DesignFolder>(`/projects/${projectId}/design/folders/${folder.id}`, { name: name.trim() }) : api.post<DesignFolder>(`/projects/${projectId}/design/folders`, { name: name.trim(), parentId: parent?.id ?? null })),
    onSuccess: async (saved) => {
      toast("ok", folder ? "Folder renamed" : "Folder added");
      await refresh();
      onDone(saved);
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={folder ? "Rename folder" : parent ? `New sub-folder in ${parent.name}` : "New folder"}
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
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate();
        }}
      >
        <Field label="Name">
          <Input value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}
