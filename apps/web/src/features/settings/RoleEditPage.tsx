import { accessBeyond, ACTIONS, type Action, isWithin, MODULES, type ModuleKey, type Permissions, type RoleInput, SENSITIVITY_HELP, SENSITIVITY_TAGS, type SensitivityTag } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft, Lock, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Field, Input, PageLoading } from "@/components/ui";
import { meQueryKey, useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels, useRoleLabel, withLabels } from "@/lib/labels";
import type { RoleView } from "@/lib/types";
import { MEMBERS_QUERY, ROLES_QUERY } from "./roles-ui";

const ACTION_LABEL: Record<Action, string> = { view: "View", create: "Create", edit: "Edit", delete: "Delete", approve: "Approve", reject: "Reject", export: "Export" };

const EMPTY: RoleInput = { name: "", description: "", allProjects: false, permissions: {}, fields: [] };

/**
 * One role (ADR 0019): its name, whether it sees every project, its module actions and the amounts it sees.
 * "new" creates a role. System roles keep their name; the admin role cannot change.
 */
export function RoleEditPage() {
  const { roleKey } = useParams({ strict: false }) as { roleKey: string };
  const isNew = roleKey === "new";
  const L = useLabels();
  const roles = useQuery({ queryKey: ROLES_QUERY, queryFn: () => api.get<RoleView[]>("/roles") });
  const role = roles.data?.find((r) => r.key === roleKey) ?? null;

  if (roles.isLoading) return <PageLoading />;
  if (roles.error) return <ErrorNote error={roles.error} />;
  if (!isNew && !role) return <ErrorNote error={new Error(`${L("role")} not found`)} />;
  return <RoleForm key={role?.key ?? "new"} role={role} />;
}

function RoleForm({ role }: { role: RoleView | null }) {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can, sees, access, allProjects } = useAccess();
  const locked = !!role?.locked;
  // Roles are managed within one's own access only (ADR 0019): a role above it cannot be changed or deleted.
  const above = !!role && !locked && !!access && !isWithin(accessBeyond(access, role));
  const canSave = !locked && !above && (role ? can("users", "edit") : can("users", "create"));
  const [value, setValue] = useState<RoleInput>(() =>
    role ? { name: role.name ?? roleLabel(role.key), description: role.description ?? "", allProjects: role.allProjects, permissions: role.permissions, fields: role.fields } : EMPTY,
  );
  const [deleting, setDeleting] = useState(false);
  const title = role ? roleLabel(role.key, role.name) : `New ${inSentence(L("role"))}`;

  const done = async (message: string) => {
    toast("ok", message);
    await Promise.all([qc.invalidateQueries({ queryKey: ROLES_QUERY }), qc.invalidateQueries({ queryKey: MEMBERS_QUERY }), qc.invalidateQueries({ queryKey: meQueryKey })]);
  };
  const save = useMutation({
    mutationFn: () => (role ? api.put<RoleView>(`/roles/${role.key}`, value) : api.post<RoleView>("/roles", value)),
    onSuccess: async (saved) => {
      await done(`${roleLabel(saved.key, saved.name)} saved`);
      if (!role) await navigate({ to: "/settings/roles/$roleKey", params: { roleKey: saved.key } });
    },
    onError: (e) => toast("error", e.message),
  });

  const has = (m: ModuleKey, a: Action) => !!value.permissions[m]?.includes(a);
  /** Any action needs view; taking view away takes the module away. */
  const toggle = (m: ModuleKey, a: Action, on: boolean) =>
    setValue((v) => {
      const current = new Set(v.permissions[m] ?? []);
      if (on) {
        current.add(a);
        current.add("view");
      } else if (a === "view") current.clear();
      else current.delete(a);
      const permissions: Permissions = { ...v.permissions, [m]: ACTIONS.filter((x) => current.has(x)) };
      return { ...v, permissions };
    });
  const toggleTag = (t: SensitivityTag, on: boolean) =>
    setValue((v) => {
      const next = new Set(v.fields);
      if (on) {
        next.add(t);
        // Margin is made of both amounts.
        if (t === "margin") ["contract_money", "cost"].forEach((x) => next.add(x as SensitivityTag));
      } else {
        next.delete(t);
        if (t !== "margin") next.delete("margin");
      }
      return { ...v, fields: SENSITIVITY_TAGS.filter((x) => next.has(x)) };
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Page
      title={title}
      subtitle={role?.system ? `System ${inSentence(L("role"))}. Its name comes from your terminology.` : `Custom ${inSentence(L("role"))}`}
      actions={
        <Link to="/settings/roles" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
          <ArrowLeft className="size-4" /> All {inSentence(L("role", "many"))}
        </Link>
      }
    >
      {locked && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-6 py-4 text-sm text-ink">
          <Lock className="size-5 shrink-0 text-brand-600" />
          The {inSentence(L("admin"))} {inSentence(L("role"))} always has every permission, sees every amount and every {inSentence(L("project"))}, so it cannot change. Create a{" "}
          {inSentence(L("role"))} for narrower access.
        </div>
      )}
      {above && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-line bg-slate-50 px-6 py-4 text-sm text-ink">
          <Lock className="size-5 shrink-0 text-muted" />
          This {inSentence(L("role"))} has more access than yours, so you can see it but not change it.
        </div>
      )}
      <form id="role-form" onSubmit={submit} className="space-y-6">
        <Card>
          <CardHeader title="About" />
          <CardBody className="grid gap-5 pt-1 lg:grid-cols-2">
            <Field label="Name" hint={role?.system ? `Rename it through the ${inSentence(L("tenant"))} terminology.` : undefined}>
              <Input value={value.name} maxLength={60} required disabled={!canSave || !!role?.system} onChange={(e) => setValue((v) => ({ ...v, name: e.target.value }))} autoFocus={!role} />
            </Field>
            <Field label="Description">
              <Input value={value.description ?? ""} maxLength={300} disabled={!canSave} placeholder="Who has it and why" onChange={(e) => setValue((v) => ({ ...v, description: e.target.value }))} />
            </Field>
            <label className="flex items-start gap-3 lg:col-span-2">
              <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={value.allProjects} disabled={!canSave || !allProjects} onChange={(e) => setValue((v) => ({ ...v, allProjects: e.target.checked }))} />
              <span className="text-sm">
                <span className="font-medium text-ink">Sees every {inSentence(L("project"))}</span>
                <span className="block text-muted">Without it, people with this {inSentence(L("role"))} see only the {inSentence(L("project", "many"))} they are added to.</span>
              </span>
            </label>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="What it may do"
            subtitle={`Per area. Every action needs view. Approve and reject decide ${inSentence(L("approval"))} steps that name the ${inSentence(L("role"))} or the person; on ${inSentence(L("observation", "many"))} they accept or reject.${canSave ? ` You can give only what your own ${inSentence(L("role"))} has.` : ""}`}
          />
          <CardBody className="px-0 pb-2 pt-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm" aria-label="Module actions">
                <thead>
                  <tr className="border-y border-line bg-[#fafafc] text-[0.8125rem] text-muted">
                    <th className="px-7 py-2.5 text-left font-semibold">Area</th>
                    {ACTIONS.map((a) => (
                      <th key={a} className="w-[5.5rem] px-2 py-2.5 text-center font-semibold">
                        {ACTION_LABEL[a]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {MODULES.map((m) => (
                    <tr key={m.key} className="border-b border-line last:border-b-0">
                      <th scope="row" className="px-7 py-3 text-left font-normal">
                        <span className="font-medium text-ink">{L(m.labelKey, m.labelForm)}</span>
                        <span className="block text-[0.8125rem] text-muted">{withLabels(m.help, L)}</span>
                      </th>
                      {ACTIONS.map((a) => {
                        const offered = (m.actions as readonly Action[]).includes(a);
                        return (
                          <td key={a} className="px-2 py-3 text-center">
                            {offered ? (
                              <input
                                type="checkbox"
                                aria-label={`${ACTION_LABEL[a]} ${L(m.labelKey, m.labelForm)}`}
                                className="size-4 accent-brand-600"
                                checked={has(m.key, a)}
                                disabled={!canSave || !can(m.key, a)}
                                onChange={(e) => toggle(m.key, a, e.target.checked)}
                              />
                            ) : (
                              <span className="text-slate-300" aria-hidden>
                                -
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Amounts it sees" subtitle={`Fields with a tag the ${inSentence(L("role"))} does not have are left out of every screen, Excel export and report.`} />
          <CardBody className="grid gap-4 pt-1 lg:grid-cols-3">
            {SENSITIVITY_TAGS.map((t) => {
              const on = value.fields.includes(t);
              return (
                <label key={t} className={cn("flex items-start gap-3 rounded-xl border px-4 py-3.5 transition-colors", on ? "border-brand-200 bg-brand-50/60" : "border-line")}>
                  <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" aria-label={L(t)} checked={on} disabled={!canSave || !sees(t)} onChange={(e) => toggleTag(t, e.target.checked)} />
                  <span className="text-sm">
                    <span className="font-medium text-ink">{L(t)}</span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted">{withLabels(SENSITIVITY_HELP[t], L)}</span>
                  </span>
                </label>
              );
            })}
          </CardBody>
        </Card>
      </form>

      {canSave && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            {role && !role.system && can("users", "delete") && (
              <Button variant="ghost" className="text-bad hover:bg-red-50 hover:text-bad" onClick={() => setDeleting(true)}>
                <Trash2 className="size-4" /> Delete {inSentence(L("role"))}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {role && <Badge>{role.memberCount === 1 ? `1 ${inSentence(L("user"))}` : `${role.memberCount} ${inSentence(L("user", "many"))}`}</Badge>}
            <Button onClick={() => navigate({ to: "/settings/roles" })}>Cancel</Button>
            <Button variant="primary" type="submit" form="role-form" loading={save.isPending} disabled={!value.name.trim()}>
              {role ? "Save changes" : `Create ${inSentence(L("role"))}`}
            </Button>
          </div>
        </div>
      )}
      {deleting && role && <DeleteRoleModal role={role} title={title} onClose={() => setDeleting(false)} onDone={done} />}
    </Page>
  );
}

function DeleteRoleModal({ role, title, onClose, onDone }: { role: RoleView; title: string; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => api.del<void>(`/roles/${role.key}`),
    onSuccess: async () => {
      await onDone(`${title} deleted`);
      await navigate({ to: "/settings/roles" });
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${title}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete {inSentence(L("role"))}
          </Button>
        </>
      }
    >
      <p className="text-[0.9375rem] text-ink">
        Only a {inSentence(L("role"))} nobody has, and no approval workflow or past approval names, can be deleted.
      </p>
    </Modal>
  );
}
