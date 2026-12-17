import { type ApprovalStepDef, can, type RoleKey } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Input, PageLoading, Select } from "@/components/ui";
import { useApproverText } from "@/features/approvals/approval-ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels, useRoleLabel } from "@/lib/labels";
import type { ApprovalWorkflowRow, RoleView } from "@/lib/types";
import { SettingsTabs } from "./SettingsTabs";

const WORKFLOWS = ["approval-workflows"];

interface Person {
  id: string;
  name: string;
  role: RoleKey;
  roleName: string | null;
}

/**
 * Approvals section of the company settings (ADR 0011): the steps each kind of record goes through. Roles with edit
 * on company settings change them.
 */
export function ApprovalWorkflowsPage() {
  const L = useLabels();
  const { can: canDo, sees } = useAccess();
  const isAdmin = canDo("settings", "edit");
  // Step amounts are contract money (ADR 0019): a role without it sees no amounts and cannot set them.
  const seesAmounts = sees("contract_money");
  const workflows = useQuery({ queryKey: WORKFLOWS, queryFn: () => api.get<ApprovalWorkflowRow[]>("/approval-workflows") });
  const people = useQuery({ queryKey: ["approval-people"], queryFn: () => api.get<Person[]>("/approval-workflows/people"), enabled: isAdmin });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api.get<RoleView[]>("/roles"), enabled: isAdmin });

  return (
    <Page
      title={`${L("tenant")} settings`}
      subtitle={`Who approves each kind of record, in which order${seesAmounts ? ", and from which amount" : ""}.${isAdmin ? "" : " Your role cannot change these."}`}
    >
      <SettingsTabs />
      {workflows.isLoading || (isAdmin && (people.isLoading || roles.isLoading)) ? (
        <PageLoading />
      ) : workflows.error ? (
        <ErrorNote error={workflows.error} />
      ) : (
        workflows.data!.map((w) => <WorkflowCard key={`${w.recordType}-${JSON.stringify(w.steps)}`} workflow={w} people={people.data ?? []} roles={roles.data ?? []} canEdit={isAdmin} seesAmounts={seesAmounts} />)
      )}
    </Page>
  );
}

const approverValue = (a: ApprovalStepDef["approver"]) => (a.kind === "role" ? `role:${a.role}` : `person:${a.identityId}`);
const parseApprover = (v: string): ApprovalStepDef["approver"] => {
  const [kind, id] = v.split(":") as [string, string];
  return kind === "role" ? { kind: "role", role: id } : { kind: "person", identityId: id };
};

function WorkflowCard({ workflow, people, roles, canEdit, seesAmounts }: { workflow: ApprovalWorkflowRow; people: Person[]; roles: RoleView[]; canEdit: boolean; seesAmounts: boolean }) {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  // Only roles with approve on the record's module are asked (ADR 0019); the others are listed but marked.
  const mayApprove = (r: RoleView) => r.locked || can(r, workflow.module, "approve");
  const qc = useQueryClient();
  const toast = useToast();
  const approverText = useApproverText();
  const [steps, setSteps] = useState<ApprovalStepDef[]>(() =>
    workflow.steps.map((s) => ({ name: s.name, approver: s.approver.kind === "role" ? { kind: "role", role: s.approver.role } : { kind: "person", identityId: s.approver.identityId }, minAmount: s.minAmount })),
  );
  const label = L(workflow.labelKey);
  const done = async (message: string) => {
    toast("ok", message);
    await qc.invalidateQueries({ queryKey: WORKFLOWS });
  };
  const save = useMutation({
    mutationFn: () => api.put<ApprovalWorkflowRow>(`/approval-workflows/${workflow.recordType}`, { steps }),
    onSuccess: () => done(`${label} ${inSentence(L("approval"))} steps saved`),
    onError: (e) => toast("error", e.message),
  });
  const reset = useMutation({
    mutationFn: () => api.del<ApprovalWorkflowRow>(`/approval-workflows/${workflow.recordType}`),
    onSuccess: () => done(`${label} ${inSentence(L("approval"))} steps back to the default`),
    onError: (e) => toast("error", e.message),
  });
  const update = (i: number, patch: Partial<ApprovalStepDef>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <Card>
      <CardHeader
        title={label}
        subtitle={`Steps a submitted ${inSentence(label)} goes through, in order.${seesAmounts ? " A step with an amount applies only from that amount upward." : ""} Any ${inSentence(L("admin"))} may also decide a step, and is asked when nobody the step names can. The person who submits never approves.`}
        actions={workflow.isDefault ? <Badge>Default</Badge> : <Badge tone="brand">Set by your {inSentence(L("tenant"))}</Badge>}
      />
      <CardBody className="pt-2">
        {!canEdit ? (
          <ol className="space-y-2">
            {workflow.steps.map((s, i) => (
              <li key={i} className="flex items-center gap-3 text-sm">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-50 text-[0.75rem] font-semibold text-brand-700">{i + 1}</span>
                <span>
                  <span className="font-medium">{s.name}</span> <span className="text-muted">· {approverText(s.approver)}</span>
                  {s.minAmount !== null && <span className="text-muted"> · from {formatMoneyShort(s.minAmount)}</span>}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                    <th className="w-12 py-2.5 pr-3 font-semibold">Step</th>
                    <th className="py-2.5 pr-3 font-semibold">Name</th>
                    <th className="py-2.5 pr-3 font-semibold">Approver</th>
                    {seesAmounts && <th className="w-48 py-2.5 pr-3 font-semibold">From amount</th>}
                    <th className="w-12 py-2.5">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {steps.map((s, i) => (
                    <tr key={i} className="border-b border-line last:border-b-0" aria-label={`Step ${i + 1}`}>
                      <td className="py-3 pr-3">
                        <span className="grid size-7 place-items-center rounded-full bg-brand-50 text-[0.8125rem] font-semibold text-brand-700">{i + 1}</span>
                      </td>
                      <td className="py-3 pr-3">
                        <Input aria-label="Step name" value={s.name} maxLength={60} onChange={(e) => update(i, { name: e.target.value })} />
                      </td>
                      <td className="py-3 pr-3">
                        <Select aria-label="Approver" value={approverValue(s.approver)} onChange={(e) => update(i, { approver: parseApprover(e.target.value) })}>
                          <optgroup label="By role">
                            {roles.map((r) => (
                              <option key={r.key} value={`role:${r.key}`}>
                                {approverText({ kind: "role", role: r.key, name: r.name ?? undefined })}
                                {mayApprove(r) ? "" : " (role cannot approve)"}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="A named person">
                            {people.map((p) => (
                              <option key={p.id} value={`person:${p.id}`}>
                                {p.name} ({roleLabel(p.role, p.roleName)})
                              </option>
                            ))}
                          </optgroup>
                        </Select>
                      </td>
                      {seesAmounts && (
                        <td className="py-3 pr-3">
                          <Input
                            aria-label="From amount"
                            aria-describedby={`${workflow.recordType}-step-${i}-amount`}
                            inputMode="decimal"
                            placeholder="Any amount"
                            value={s.minAmount ?? ""}
                            onChange={(e) => update(i, { minAmount: e.target.value.trim() === "" ? null : e.target.value.trim() })}
                          />
                          {/* The typed rupees read back in lakh and crore, so 10000000 is plainly ₹1.00 Cr. */}
                          {s.minAmount !== null && Number(s.minAmount) > 0 && (
                            <p id={`${workflow.recordType}-step-${i}-amount`} className="tabular mt-1 text-[0.8125rem] text-muted">
                              From {formatMoneyShort(s.minAmount)}
                            </p>
                          )}
                        </td>
                      )}
                      <td className="py-3 text-right">
                        <Button size="sm" variant="ghost" aria-label={`Remove step ${i + 1}`} title="Remove step" disabled={steps.length === 1} onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}>
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!seesAmounts && <p className="mt-4 text-[0.8125rem] text-muted">Your role does not show contract amounts, so steps that apply from an amount are changed by someone who sees them.</p>}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <Button size="sm" disabled={steps.length >= 10} onClick={() => setSteps((x) => [...x, { name: "", approver: { kind: "role", role: "admin" }, minAmount: null }])}>
                <Plus className="size-4" /> Add step
              </Button>
              <div className="flex items-center gap-2">
                {!workflow.isDefault && (
                  <Button variant="ghost" loading={reset.isPending} onClick={() => reset.mutate()}>
                    Use the default
                  </Button>
                )}
                <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
                  Save steps
                </Button>
              </div>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
