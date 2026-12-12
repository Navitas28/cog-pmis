import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Lock, Plus } from "lucide-react";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { inSentence, useLabels, useRoleLabel } from "@/lib/labels";
import type { RoleView } from "@/lib/types";
import { ROLES_QUERY, roleSummary } from "./roles-ui";
import { SettingsTabs } from "./SettingsTabs";

/** Roles section of the company settings (ADR 0019): every role of the company, with what it allows. */
export function RolesPage() {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  const navigate = useNavigate();
  const { can } = useAccess();
  const roles = useQuery({ queryKey: ROLES_QUERY, queryFn: () => api.get<RoleView[]>("/roles") });

  return (
    <Page title={`${L("tenant")} settings`} subtitle={`What each ${inSentence(L("role"))} may do in each area, and which amounts it sees. Screens, Excel exports and reports follow it.`}>
      <SettingsTabs />
      <Card>
        <CardHeader
          title={L("role", "many")}
          subtitle={`The three system ${inSentence(L("role", "many"))} come with every ${inSentence(L("tenant"))}. Add your own for narrower access, for example a ${inSentence(L("role"))} without rates and amounts.`}
          actions={
            can("users", "create") && (
              <Button variant="primary" onClick={() => navigate({ to: "/settings/roles/$roleKey", params: { roleKey: "new" } })}>
                <Plus className="size-4" /> New {inSentence(L("role"))}
              </Button>
            )
          }
        />
        <CardBody className="px-0 pb-2 pt-0">
          {roles.isLoading ? (
            <PageLoading />
          ) : roles.error ? (
            <ErrorNote error={roles.error} />
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {roles.data!.map((r) => (
                <li key={r.key}>
                  <Link
                    to="/settings/roles/$roleKey"
                    params={{ roleKey: r.key }}
                    aria-label={roleLabel(r.key, r.name)}
                    className="group flex items-center gap-4 px-7 py-4 transition-colors hover:bg-slate-50/70"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{roleLabel(r.key, r.name)}</span>
                        {r.system ? <Badge>System</Badge> : <Badge tone="brand">Custom</Badge>}
                        {r.locked && (
                          <span className="inline-flex items-center gap-1 text-[0.8125rem] text-muted">
                            <Lock className="size-3.5" /> Every permission
                          </span>
                        )}
                      </div>
                      {r.description && <p className="mt-0.5 truncate text-sm text-muted">{r.description}</p>}
                      <p className="mt-1 text-[0.8125rem] text-muted">{roleSummary(r, L)}</p>
                    </div>
                    <span className="tabular shrink-0 text-sm text-muted">
                      {r.memberCount} {r.memberCount === 1 ? inSentence(L("user")) : inSentence(L("user", "many"))}
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-slate-400 transition-colors group-hover:text-brand-600" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </Page>
  );
}
