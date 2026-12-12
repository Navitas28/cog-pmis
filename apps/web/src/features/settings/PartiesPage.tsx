import { PARTY_ROLES, type PartyRole } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { Building2, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorNote, Input, PageLoading, Segmented } from "@/components/ui";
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
}

/** Parties section of the company settings (domain model 6): the organisations the company deals with. */
export function PartiesPage() {
  const L = useLabels();
  const [role, setRole] = useState<PartyRole | "all">("all");
  const [search, setSearch] = useState("");
  const parties = useQuery({
    queryKey: ["parties", "all"],
    queryFn: () => api.get<PartyRow[]>("/parties"),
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
                    <th className="px-4 py-2.5 font-semibold">Tax id</th>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </Page>
  );
}
