import { accessBeyond, ADMIN_ROLE, isWithin } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Lock, Users } from "lucide-react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, Select } from "@/components/ui";
import { meQueryKey, useAccess, useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels, useRoleLabel } from "@/lib/labels";
import type { MemberView, RoleView } from "@/lib/types";
import { MEMBERS_QUERY, ROLES_QUERY } from "./roles-ui";
import { SettingsTabs } from "./SettingsTabs";

/** Users section of the company settings (ADR 0019): every member and their role. Roles with edit on users change roles. */
export function UsersPage() {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { can, access } = useAccess();
  const canView = can("users", "view");
  const canEdit = can("users", "edit");
  const members = useQuery({ queryKey: MEMBERS_QUERY, queryFn: () => api.get<MemberView[]>("/members"), enabled: canView });
  const roles = useQuery({ queryKey: ROLES_QUERY, queryFn: () => api.get<RoleView[]>("/roles"), enabled: canView });
  const setRole = useMutation({
    mutationFn: ({ member, role }: { member: MemberView; role: string }) => api.put<MemberView>(`/members/${member.id}/role`, { role }),
    onSuccess: async (m, v) => {
      const r = roles.data?.find((x) => x.key === v.role);
      toast("ok", `${m.name} is now ${inSentence(roleLabel(v.role, r?.name))}`);
      await Promise.all([qc.invalidateQueries({ queryKey: MEMBERS_QUERY }), qc.invalidateQueries({ queryKey: ROLES_QUERY }), qc.invalidateQueries({ queryKey: meQueryKey })]);
    },
    onError: (e) => toast("error", e.message),
  });
  const nameOf = (key: string) => roleLabel(key, roles.data?.find((r) => r.key === key)?.name);
  /**
   * Roles the API lets this person hand out or take away (ADR 0019): within their own access, and the admin role
   * only for an admin.
   */
  const assignable = (key: string) => {
    const r = roles.data?.find((x) => x.key === key);
    if (!r || !access) return false;
    if (key === ADMIN_ROLE && access.role.key !== ADMIN_ROLE) return false;
    return isWithin(accessBeyond(access, r));
  };

  return (
    <Page title={`${L("tenant")} settings`} subtitle={`Everyone in the ${inSentence(L("tenant"))} and the ${inSentence(L("role"))} that decides what they can do and see.`}>
      <SettingsTabs />
      <Card>
        <CardHeader
          title={L("user", "many")}
          subtitle={
            <>
              A change applies at once, on the next screen they open. You can give only {inSentence(L("role", "many"))} within your own access, and not change your own. What each{" "}
              {inSentence(L("role"))} allows is under{" "}
              <Link to="/settings/roles" className="text-brand-700 hover:underline">
                {L("role", "many")}
              </Link>
              .
            </>
          }
        />
        <CardBody className={cn(members.data?.length ? "px-0 pb-2" : undefined)}>
          {!canView ? (
            <p className="text-sm text-muted">Your role does not show the {inSentence(L("user", "many"))}.</p>
          ) : members.isLoading || roles.isLoading ? (
            <PageLoading />
          ) : members.error || roles.error ? (
            <ErrorNote error={members.error ?? roles.error} />
          ) : members.data!.length === 0 ? (
            <EmptyState icon={Users} title={`No ${inSentence(L("user", "many"))} yet`} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                    <th className="px-7 py-2.5 font-semibold">Name</th>
                    <th className="px-4 py-2.5 font-semibold">Email</th>
                    <th className="w-64 px-4 py-2.5 font-semibold">{L("role")}</th>
                    <th className="px-7 py-2.5 text-right font-semibold">{L("project", "many")}</th>
                  </tr>
                </thead>
                <tbody>
                  {members.data!.map((m) => {
                    const self = m.identityId === me?.identity?.id;
                    const why = self ? `Nobody changes their own ${inSentence(L("role"))}` : !assignable(m.role) ? `This ${inSentence(L("role"))} has more access than yours` : null;
                    return (
                      <tr key={m.id} aria-label={m.name} className={cn("border-b border-line last:border-b-0", !m.active && "text-muted")}>
                        <td className="px-7 py-3 font-medium">
                          {m.name}
                          {self && <span className="ml-2 text-[0.8125rem] font-normal text-muted">(you)</span>}
                          {!m.active && <Badge className="ml-2">Inactive</Badge>}
                        </td>
                        <td className="px-4 py-3 text-muted">{m.email}</td>
                        <td className="px-4 py-2">
                          {canEdit && why ? (
                            <span className="inline-flex items-center gap-1.5 px-3 text-ink" title={why} aria-label={`${L("role")} of ${m.name}: ${nameOf(m.role)}. ${why}`}>
                              {nameOf(m.role)}
                              <Lock className="size-3.5 text-slate-400" aria-hidden />
                            </span>
                          ) : canEdit ? (
                            <Select
                              aria-label={`${L("role")} of ${m.name}`}
                              value={m.role}
                              disabled={setRole.isPending}
                              onChange={(e) => setRole.mutate({ member: m, role: e.target.value })}
                            >
                              {roles.data!.map((r) => (
                                <option key={r.key} value={r.key} disabled={r.key !== m.role && !assignable(r.key)}>
                                  {roleLabel(r.key, r.name)}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            nameOf(m.role)
                          )}
                        </td>
                        <td className="tabular px-7 py-3 text-right text-muted">{roles.data!.find((r) => r.key === m.role)?.allProjects ? "All" : m.projectCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </Page>
  );
}
