import { accessBeyond, ADMIN_ROLE, formatPhone, isWithin, normalizePhone } from "@pmis/shared";
import { countryName, PhoneCountrySelect, phonePlaceholder, useRememberedPhoneCountry } from "@/components/phone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Lock, Plus, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, Select } from "@/components/ui";
import { meQueryKey, useAccess, useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels, useRoleLabel } from "@/lib/labels";
import type { MemberView, ProjectSummary, RoleView } from "@/lib/types";
import { MEMBERS_QUERY, ROLES_QUERY } from "./roles-ui";
import { SettingsTabs } from "./SettingsTabs";

const PROJECTS_QUERY = ["projects"] as const;

/**
 * Users section of the company settings (ADR 0019, shortcut 68): every member, their role and their projects.
 * Roles with create on users add people, who sign in with a code sent to their phone; roles with edit on users change
 * roles and projects, and deactivate people.
 */
export function UsersPage() {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { can, access } = useAccess();
  const canView = can("users", "view");
  const canCreate = can("users", "create");
  const canEdit = can("users", "edit");
  const [adding, setAdding] = useState(false);
  const [editingProjects, setEditingProjects] = useState<MemberView | null>(null);
  const [deactivating, setDeactivating] = useState<MemberView | null>(null);
  const members = useQuery({ queryKey: MEMBERS_QUERY, queryFn: () => api.get<MemberView[]>("/members"), enabled: canView });
  const roles = useQuery({ queryKey: ROLES_QUERY, queryFn: () => api.get<RoleView[]>("/roles"), enabled: canView });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: MEMBERS_QUERY }), qc.invalidateQueries({ queryKey: ROLES_QUERY }), qc.invalidateQueries({ queryKey: meQueryKey })]);
  const setRole = useMutation({
    mutationFn: ({ member, role }: { member: MemberView; role: string }) => api.put<MemberView>(`/members/${member.id}/role`, { role }),
    onSuccess: async (m, v) => {
      const r = roles.data?.find((x) => x.key === v.role);
      toast("ok", `${m.name} is now ${inSentence(roleLabel(v.role, r?.name))}`);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const reactivate = useMutation({
    mutationFn: (member: MemberView) => api.put<MemberView>(`/members/${member.id}/active`, { active: true }),
    onSuccess: async (m) => {
      toast("ok", `${m.name} can sign in again`);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const roleOf = (key: string) => roles.data?.find((r) => r.key === key);
  const nameOf = (key: string) => roleLabel(key, roleOf(key)?.name);
  /**
   * Roles the API lets this person hand out or take away (ADR 0019): within their own access, and the admin role
   * only for an admin.
   */
  const assignable = (key: string) => {
    const r = roleOf(key);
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
          actions={
            canCreate && (
              <Button variant="primary" onClick={() => setAdding(true)} disabled={!roles.data}>
                <Plus className="size-4" />
                Add {inSentence(L("user"))}
              </Button>
            )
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
                    <th className="px-4 py-2.5 font-semibold">Mobile</th>
                    <th className="w-64 px-4 py-2.5 font-semibold">{L("role")}</th>
                    <th className="px-4 py-2.5 text-right font-semibold">{L("project", "many")}</th>
                    <th className="px-7 py-2.5 text-right font-semibold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {members.data!.map((m) => {
                    const self = m.identityId === me?.identity?.id;
                    const above = !assignable(m.role);
                    const why = self ? `Nobody changes their own ${inSentence(L("role"))}` : above ? `This ${inSentence(L("role"))} has more access than yours` : null;
                    const allProjects = roleOf(m.role)?.allProjects;
                    const projectsText = allProjects ? "All" : String(m.projectCount);
                    return (
                      <tr key={m.id} aria-label={m.name} className={cn("border-b border-line last:border-b-0", !m.active && "text-muted")}>
                        <td className="px-7 py-3">
                          <div className="font-medium">
                            {m.name}
                            {self && <span className="ml-2 text-[0.8125rem] font-normal text-muted">(you)</span>}
                            {!m.active && <Badge className="ml-2">Inactive</Badge>}
                          </div>
                          <div className="text-[0.8125rem] text-muted">{m.email}</div>
                        </td>
                        <td className="tabular whitespace-nowrap px-4 py-3 text-muted">{m.phone ? formatPhone(m.phone) : "-"}</td>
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
                        <td className="tabular px-4 py-3 text-right">
                          {canEdit && !allProjects && !above ? (
                            <button
                              type="button"
                              className="rounded font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                              aria-label={`${L("project", "many")} of ${m.name}: ${projectsText}`}
                              title={`Choose the ${inSentence(L("project", "many"))} of ${m.name}`}
                              onClick={() => setEditingProjects(m)}
                            >
                              {projectsText}
                            </button>
                          ) : (
                            <span className="text-muted" title={allProjects ? `This ${inSentence(L("role"))} sees every ${inSentence(L("project"))}` : undefined}>
                              {projectsText}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-7 py-3 text-right">
                          {canEdit && !self && !above && (m.active ? (
                            <Button variant="ghost" size="sm" className="text-bad hover:bg-red-50 hover:text-bad" aria-label={`Deactivate ${m.name}`} onClick={() => setDeactivating(m)}>
                              Deactivate
                            </Button>
                          ) : (
                            <Button variant="ghost" size="sm" aria-label={`Reactivate ${m.name}`} loading={reactivate.isPending && reactivate.variables?.id === m.id} onClick={() => reactivate.mutate(m)}>
                              Reactivate
                            </Button>
                          ))}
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
      {adding && roles.data && <AddMemberModal roles={roles.data} assignable={assignable} onClose={() => setAdding(false)} onDone={refresh} />}
      {editingProjects && <MemberProjectsModal member={editingProjects} onClose={() => setEditingProjects(null)} onDone={refresh} />}
      {deactivating && <DeactivateModal member={deactivating} onClose={() => setDeactivating(null)} onDone={refresh} />}
    </Page>
  );
}

/** Ticks for the projects the caller can open, which are the only ones they can add someone to. */
function ProjectChecklist({ selected, onChange, label }: { selected: string[]; onChange: (ids: string[]) => void; label: string }) {
  const L = useLabels();
  const projects = useQuery({ queryKey: PROJECTS_QUERY, queryFn: () => api.get<ProjectSummary[]>("/projects") });
  if (projects.isLoading) return <PageLoading />;
  if (projects.error) return <ErrorNote error={projects.error} />;
  if (!projects.data!.length) return <p className="text-sm text-muted">No {inSentence(L("project", "many"))} yet.</p>;
  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm font-medium text-ink">{label}</legend>
      <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
        {projects.data!.map((p) => {
          const on = selected.includes(p.id);
          return (
            <label key={p.id} className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition-colors", on ? "bg-brand-50/60" : "hover:bg-slate-50")}>
              <input type="checkbox" className="size-4 accent-brand-600" checked={on} onChange={(e) => onChange(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))} />
              <span className="text-sm text-ink">{p.name}</span>
              <span className="ml-auto text-[0.8125rem] text-muted">{p.code}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function AddMemberModal({ roles, assignable, onClose, onDone }: { roles: RoleView[]; assignable: (key: string) => boolean; onClose: () => void; onDone: () => Promise<unknown> }) {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  const toast = useToast();
  const offered = roles.filter((r) => assignable(r.key));
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useRememberedPhoneCountry();
  const e164 = normalizePhone(phone, country);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(() => (offered.find((r) => r.key !== ADMIN_ROLE) ?? offered[0])?.key ?? "");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [touched, setTouched] = useState({ phone: false, email: false });
  const allProjects = roles.find((r) => r.key === role)?.allProjects;
  const phoneError = touched.phone && phone.trim() && !e164 ? `This is not a mobile number in ${countryName(country)}. Pick the right country code.` : undefined;
  const emailError = touched.email && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? "This is not an email address" : undefined;
  const ready = name.trim() && e164 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && role;
  const add = useMutation({
    mutationFn: () => api.post<MemberView>("/members", { name: name.trim(), phone: e164, email: email.trim(), role, projectIds: allProjects ? [] : projectIds }),
    onSuccess: async (m) => {
      // Non-breaking spaces keep the number on one line in the toast.
      toast("ok", `${m.name} added. They sign in with a code sent to ${formatPhone(m.phone!).replace(/ /g, "\u00a0")}.`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) add.mutate();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Add ${inSentence(L("user"))}`}
      subtitle="They sign in with a one-time code sent to their mobile, so no password is needed."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="add-member" loading={add.isPending} disabled={!ready}>
            Add {inSentence(L("user"))}
          </Button>
        </>
      }
    >
      <form id="add-member" onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <Input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Mobile number" hint="The sign-in code goes here." error={phoneError} htmlFor="member-phone">
            <div className="flex gap-2">
              <PhoneCountrySelect value={country} onChange={setCountry} className="h-10 rounded-lg border border-line bg-white px-3" />
              <Input
                id="member-phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder={phonePlaceholder(country)}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
              />
            </div>
          </Field>
          <Field label="Email" hint="Notifications go here." error={emailError}>
            <Input type="email" autoComplete="off" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, email: true }))} />
          </Field>
        </div>
        <Field label={L("role")} hint={`Decides what they can do and see. You can give only ${inSentence(L("role", "many"))} within your own access.`}>
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            {offered.map((r) => (
              <option key={r.key} value={r.key}>
                {roleLabel(r.key, r.name)}
              </option>
            ))}
          </Select>
        </Field>
        {allProjects ? (
          <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-muted">
            This {inSentence(L("role"))} sees every {inSentence(L("project"))}, so there is nothing to add them to.
          </p>
        ) : (
          <ProjectChecklist label={L("project", "many")} selected={projectIds} onChange={setProjectIds} />
        )}
      </form>
    </Modal>
  );
}

function MemberProjectsModal({ member, onClose, onDone }: { member: MemberView; onClose: () => void; onDone: () => Promise<unknown> }) {
  const L = useLabels();
  const toast = useToast();
  const [projectIds, setProjectIds] = useState(member.projectIds);
  const save = useMutation({
    mutationFn: () => api.put<MemberView>(`/members/${member.id}/projects`, { projectIds }),
    onSuccess: async (m) => {
      toast("ok", `${m.name} is on ${m.projectCount} ${inSentence(L("project", m.projectCount === 1 ? "one" : "many"))}`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`${L("project", "many")} of ${member.name}`}
      subtitle={`They see only the ${inSentence(L("project", "many"))} ticked here, and get approval tasks only on those.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <ProjectChecklist label={L("project", "many")} selected={projectIds} onChange={setProjectIds} />
    </Modal>
  );
}

function DeactivateModal({ member, onClose, onDone }: { member: MemberView; onClose: () => void; onDone: () => Promise<unknown> }) {
  const toast = useToast();
  const deactivate = useMutation({
    mutationFn: () => api.put<MemberView>(`/members/${member.id}/active`, { active: false }),
    onSuccess: async (m) => {
      toast("ok", `${m.name} can no longer sign in`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Deactivate ${member.name}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={deactivate.isPending} onClick={() => deactivate.mutate()}>
            Deactivate
          </Button>
        </>
      }
    >
      <p className="text-[0.9375rem] text-ink">
        They are signed out on their next click and cannot sign in, and they get no new tasks. What they did stays, with their name. You can reactivate them later.
      </p>
    </Modal>
  );
}
