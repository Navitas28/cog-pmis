import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, formatTimeAgo } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApiKeyRow } from "@/lib/types";
import { SettingsTabs } from "./SettingsTabs";

const API_KEYS_QUERY = ["api-keys"];

/** Integrations section of the company settings: API keys for adapters (domain model 21), for roles with the integrations module. */
export function IntegrationsPage() {
  const L = useLabels();
  const { can } = useAccess();
  const isAdmin = can("integrations", "view");
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null);
  const keys = useQuery({ queryKey: API_KEYS_QUERY, queryFn: () => api.get<ApiKeyRow[]>("/api-keys"), enabled: isAdmin });

  return (
    <Page title={`${L("tenant")} settings`} subtitle="Other systems, such as camera AI, send data through the public API with an API key.">
      <SettingsTabs />
      <Card>
        <CardHeader
          title="API keys"
          subtitle={`Each key lets one system act for this ${inSentence(L("tenant"))}. Only a fingerprint of the key is stored, so a lost key cannot be shown again: revoke it and create a new one.`}
          actions={
            can("integrations", "create") && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="size-4" />
                Create API key
              </Button>
            )
          }
        />
        <CardBody className={cn(isAdmin && keys.data?.length ? "px-0 pb-2" : undefined)}>
          {!isAdmin ? (
            <p className="text-sm text-muted">Your role does not manage API keys.</p>
          ) : keys.isLoading ? (
            <PageLoading />
          ) : keys.error ? (
            <ErrorNote error={keys.error} />
          ) : keys.data!.length === 0 ? (
            <EmptyState icon={KeyRound} title="No API keys yet" body="Create a key for each system that sends data, so each one can be revoked on its own." />
          ) : (
            <KeyTable rows={keys.data!} onRevoke={can("integrations", "delete") ? setRevoking : undefined} />
          )}
        </CardBody>
      </Card>
      {creating && <CreateKeyModal onClose={() => setCreating(false)} />}
      {revoking && <RevokeKeyModal row={revoking} onClose={() => setRevoking(null)} />}
    </Page>
  );
}

function KeyTable({ rows, onRevoke }: { rows: ApiKeyRow[]; onRevoke?: (row: ApiKeyRow) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
            <th className="px-7 py-2.5 font-semibold">Name</th>
            <th className="px-4 py-2.5 font-semibold">Key</th>
            <th className="px-4 py-2.5 font-semibold">Created</th>
            <th className="px-4 py-2.5 font-semibold">Last used</th>
            <th className="px-7 py-2.5 text-right font-semibold">
              <span className="sr-only">Status</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((k) => (
            <tr key={k.id} aria-label={k.name} className={cn("border-b border-line last:border-b-0", k.revokedAt && "text-muted")}>
              <td className="px-7 py-3 font-medium">{k.name}</td>
              <td className="px-4 py-3">
                <code className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[0.8125rem]">{`pmis_${k.prefix}_…`}</code>
              </td>
              <td className="px-4 py-3" title={formatDateTime(k.createdAt)}>
                {formatDate(k.createdAt)}
              </td>
              <td className="px-4 py-3" title={k.lastUsedAt ? formatDateTime(k.lastUsedAt) : undefined}>
                {k.lastUsedAt ? formatTimeAgo(k.lastUsedAt) : "Never"}
              </td>
              <td className="px-7 py-3 text-right">
                {k.revokedAt ? (
                  <span title={formatDateTime(k.revokedAt)}>
                    <Badge>Revoked {formatDate(k.revokedAt)}</Badge>
                  </span>
                ) : (
                  onRevoke && (
                    <Button variant="ghost" size="sm" className="text-bad hover:bg-red-50 hover:text-bad" onClick={() => onRevoke(k)}>
                      Revoke
                    </Button>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CreateKeyModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: (n: string) => api.post<{ id: string; key: string }>("/api-keys", { name: n }),
    onSuccess: () => qc.invalidateQueries({ queryKey: API_KEYS_QUERY }),
    onError: (e) => toast("error", e.message),
  });
  const key = create.data?.key;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) create.mutate(name.trim());
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(key!);
      setCopied(true);
    } catch {
      toast("error", "Could not copy. Select the key and copy it by hand.");
    }
  };

  if (key) {
    return (
      <Modal open onClose={onClose} title={`API key for ${create.variables}`} subtitle="Copy the key now. It is not shown again." footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <Field label="API key" hint="Send it as Authorization: Bearer <key>.">
          <div className="flex gap-2">
            <Input readOnly value={key} className="font-mono text-[0.8125rem]" onFocus={(e) => e.currentTarget.select()} />
            <Button onClick={copy} aria-label="Copy key" className="shrink-0">
              {copied ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </Field>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Create API key"
      subtitle="Name the system that will use it, so you know which key to revoke later."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="create-api-key" loading={create.isPending} disabled={!name.trim()}>
            Create key
          </Button>
        </>
      }
    >
      <form id="create-api-key" onSubmit={submit}>
        <Field label="Name">
          <Input autoFocus maxLength={100} placeholder="Camera AI, site 3" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

function RevokeKeyModal({ row, onClose }: { row: ApiKeyRow; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => api.del<void>(`/api-keys/${row.id}`),
    onSuccess: async () => {
      toast("ok", "API key revoked");
      await qc.invalidateQueries({ queryKey: API_KEYS_QUERY });
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Revoke ${row.name}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={revoke.isPending} onClick={() => revoke.mutate()}>
            Revoke key
          </Button>
        </>
      }
    >
      <p className="text-[0.9375rem] text-ink">
        Systems using this key stop working at once, and the key cannot be turned back on. The key stays in the list with the date it was revoked.
      </p>
    </Modal>
  );
}
