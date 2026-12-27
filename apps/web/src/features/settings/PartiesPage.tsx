import { PARTY_ROLES, type PartyRole } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Input, PageLoading, Segmented } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { ExportButton } from "@/features/exports/ExportButton";
import { ImportButton } from "@/features/imports/ImportButton";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import { SettingsTabs } from "./SettingsTabs";

interface PartyRow {
  id: string;
  name: string;
  roles: PartyRole[];
  taxId: string | null;
  legalName: string | null;
  tradeName: string | null;
  address: string | null;
  state: string | null;
  gstStatus: string | null;
  gstProblem: string | null;
  /** The background fetch of the GST details: pending, done or failed; null when none was needed. */
  gstLookupState: "pending" | "done" | "failed" | null;
}

/** Asks before removing a party nobody uses; the server refuses one that is used and says where (ADR 0035). */
function RemovePartyModal({ party, onClose }: { party: PartyRow; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: () => api.del(`/parties/${party.id}`),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["parties"] });
      toast("ok", `${party.name} removed`);
      onClose();
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Remove ${party.name}?`}
      subtitle={`This cannot be undone. A ${inSentence(L("party"))} that a ${inSentence(L("contract"))}, ${inSentence(L("project"))}, ${inSentence(L("vendor_order"))} or person uses cannot be removed.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            <Trash2 className="size-4" /> Remove
          </Button>
        </>
      }
    >
      {party.gstProblem && <p className="text-sm text-muted">GST problem: {party.gstProblem}</p>}
      {remove.error && <ErrorNote error={remove.error} compact />}
    </Modal>
  );
}

/** Parties section of the company settings (domain model 6): the organisations the company deals with. */
export function PartiesPage() {
  const L = useLabels();
  const [role, setRole] = useState<PartyRole | "all">("all");
  const [search, setSearch] = useState("");
  const [removing, setRemoving] = useState<PartyRow | null>(null);
  const mayRemove = useAccess().can("settings", "edit");
  const parties = useQuery({
    queryKey: ["parties", "all"],
    queryFn: () => api.get<PartyRow[]>("/parties"),
    // While the background fetch has parties pending, look again so Pending turns into Done on its own: every 5 seconds at first,
    // then less often, up to 2 minutes, because on a used-up plan the fetch can wait for weeks and an open page should not ask all that time.
    refetchInterval: (q) => (q.state.data?.some((p) => p.gstLookupState === "pending") ? Math.min(120_000, 5_000 * 2 ** Math.min(q.state.dataUpdateCount, 5)) : false),
  });
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (parties.data ?? []).filter((p) => (role === "all" || p.roles.includes(role)) && (!q || p.name.toLowerCase().includes(q) || (p.taxId ?? "").toLowerCase().includes(q)));
  }, [parties.data, role, search]);

  return (
    <Page title={`${L("tenant")} settings`} subtitle={`${L("customer", "many")}, ${inSentence(L("vendor", "many"))} and the other organisations this ${inSentence(L("tenant"))} deals with.`}>
      <SettingsTabs />
      <Card>
        <CardHeader
          title={L("party", "many")}
          subtitle={`${L("party", "many")} are shared by every ${inSentence(L("project"))}. A ${inSentence(L("party"))} can hold several ${inSentence(L("role", "many"))}.`}
          actions={
            <>
              <ImportButton entity="party" projectId={null} invalidate={["parties"]} />
              <ExportButton entity="party" path="/parties/export" filters={{ role: role === "all" ? null : role, search }} />
            </>
          }
        />
        <CardBody>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <Segmented value={role} onChange={setRole} options={[{ value: "all" as const, label: "All" }, ...PARTY_ROLES.map((r) => ({ value: r, label: L(r, "many") }))]} />
            <div className="relative w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <Input
                className="pl-9"
                placeholder={`Search ${inSentence(L("party", "many"))}`}
                aria-label={`Search ${inSentence(L("party", "many"))}`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
          {parties.isLoading ? (
            <PageLoading />
          ) : parties.error ? (
            <ErrorNote error={parties.error} />
          ) : shown.length === 0 ? (
            <EmptyState
              icon={Building2}
              title={`No ${inSentence(L("party", "many"))} here`}
              body={search || role !== "all" ? "Nothing matches these filters." : `${L("customer", "many")} are added when a ${inSentence(L("project"))} is created.`}
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                    <th className="px-4 py-2.5 font-semibold">Name</th>
                    <th className="px-4 py-2.5 font-semibold">{L("role", "many")}</th>
                    <th className="px-4 py-2.5 font-semibold">GSTIN</th>
                    <th className="px-4 py-2.5 font-semibold">Legal name</th>
                    <th className="px-4 py-2.5 font-semibold">State</th>
                    <th className="px-4 py-2.5 font-semibold">GST status</th>
                    <th className="px-4 py-2.5 font-semibold">Details</th>
                    <th className="px-4 py-2.5 font-semibold">Problem</th>
                    {mayRemove && <th className="w-px px-4 py-2.5" />}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.id} aria-label={p.name} className="border-b border-line last:border-b-0">
                      <td className="px-4 py-3 font-medium">{p.name}</td>
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap gap-1.5">
                          {p.roles.map((r) => (
                            <Badge key={r} tone={r === "own" ? "brand" : "neutral"}>
                              {L(r)}
                            </Badge>
                          ))}
                        </span>
                      </td>
                      <td className="tabular px-4 py-3 text-muted">{p.taxId ?? ""}</td>
                      <td className="px-4 py-3 text-muted" title={p.address ?? undefined}>
                        {p.legalName ?? ""}
                      </td>
                      <td className="px-4 py-3 text-muted">{p.state ?? ""}</td>
                      <td className="px-4 py-3">{p.gstStatus ? <Badge tone={/^active$/i.test(p.gstStatus) ? "ok" : "warn"}>{p.gstStatus}</Badge> : ""}</td>
                      <td className="px-4 py-3">
                        {p.gstLookupState === "pending" && <Badge tone="warn">Pending</Badge>}
                        {p.gstLookupState === "done" && <Badge tone="ok">Done</Badge>}
                        {p.gstLookupState === "failed" && <Badge tone="bad">Failed</Badge>}
                      </td>
                      <td className="max-w-64 px-4 py-3 text-[0.8125rem] text-bad">{p.gstProblem ?? ""}</td>
                      {mayRemove && (
                        <td className="px-4 py-3 text-right">
                          {!p.roles.includes("own") && (
                            <button type="button" aria-label={`Remove ${p.name}`} className="text-muted hover:text-bad" onClick={() => setRemoving(p)}>
                              <Trash2 className="size-4" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
      {removing && <RemovePartyModal party={removing} onClose={() => setRemoving(null)} />}
    </Page>
  );
}
