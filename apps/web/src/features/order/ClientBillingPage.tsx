import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ConfirmButton } from "@/components/overlay";
import { Page } from "@/components/Page";
import { Button, Card, CardBody, CardHeader, ErrorNote, Field, HiddenForRole, Input, PageLoading, Segmented, Select } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatDate, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { BoqSelect, DataTable, DetailModal, Facts, FormModal, NoteField, PromptModal, qty, RemoveButton, Row, rupees, StatusBadge, SubmitButton, tdRight, useAction, useBoqItems } from "./order-ui";
import type { ClientInvoice, ClientOrder, ClientProposal } from "./types";

export const CLIENT_TABS = ["proposals", "orders", "invoices", "payments"] as const;
export type ClientTab = (typeof CLIENT_TABS)[number];
export interface ClientSearch {
  tab?: ClientTab;
  open?: string;
  thread?: string;
}
export const validateClientSearch = (s: Record<string, unknown>): ClientSearch => ({
  tab: CLIENT_TABS.find((t) => t === s.tab),
  open: typeof s.open === "string" ? s.open : undefined,
  thread: typeof s.thread === "string" ? s.thread : undefined,
});

type Open = { openId: string | null; setOpenId: (id: string | null) => void };

// ---------- Proposals for the client ----------

interface LineDraft {
  key: number;
  boqItemId: string;
  quantity: string;
  rate: string;
  gstPercent: string;
}
let keyNo = 0;

function ProposalForm({ projectId, existing, onClose }: { projectId: string; existing?: ClientProposal; onClose: () => void }) {
  const L = useLabels();
  const boq = useBoqItems(projectId);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const [lines, setLines] = useState<LineDraft[]>(existing?.lines?.map((l) => ({ key: keyNo++, boqItemId: l.boqItemId, quantity: l.quantity, rate: l.rate ?? "", gstPercent: l.gstPercent ?? "18" })) ?? [{ key: keyNo++, boqItemId: "", quantity: "", rate: "", gstPercent: "18" }]);
  const set = (key: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const items = boq.data ?? [];
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `New ${inSentence(L("client_proposal"))}`}
      subtitle={`A priced offer of ${inSentence(L("boq_item", "many"))}, approved inside the ${inSentence(L("tenant"))} before it is sent.`}
      size="xl"
      onClose={onClose}
      save={() => {
        const body = { title, validUntil: validUntil || undefined, note, lines: lines.map((l) => ({ boqItemId: l.boqItemId, quantity: l.quantity, rate: l.rate, gstPercent: l.gstPercent })) };
        return existing ? api.put(`/projects/${projectId}/client-proposals/${existing.id}`, body) : api.post(`/projects/${projectId}/client-proposals`, body);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={160} />
        </Field>
        <Field label="Valid until">
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Lines</p>
        {lines.map((l) => (
          <div key={l.key} className="grid grid-cols-[2fr_6rem_6rem_5rem_2rem] items-center gap-2">
            <BoqSelect items={items} value={l.boqItemId} onChange={(v) => set(l.key, { boqItemId: v, rate: l.rate || (items.find((i) => i.id === v)?.rate ?? "") })} />
            <Input placeholder="Qty" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} required aria-label="Quantity" />
            <Input placeholder="Rate" inputMode="decimal" value={l.rate} onChange={(e) => set(l.key, { rate: e.target.value })} required aria-label="Rate" />
            <Input placeholder="Tax %" inputMode="decimal" value={l.gstPercent} onChange={(e) => set(l.key, { gstPercent: e.target.value })} aria-label="Tax percent" />
            <button type="button" aria-label="Remove line" className="text-muted hover:text-bad" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button type="button" size="sm" onClick={() => setLines((ls) => [...ls, { key: keyNo++, boqItemId: "", quantity: "", rate: "", gstPercent: "18" }])}>
          <Plus className="size-4" /> Add line
        </Button>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function DecisionForm({ projectId, proposal, onClose }: { projectId: string; proposal: ClientProposal; onClose: () => void }) {
  const L = useLabels();
  const [decision, setDecision] = useState<"accepted" | "declined">("accepted");
  const [decidedOn, setDecidedOn] = useState(todayIso());
  const [note, setNote] = useState("");
  return (
    <FormModal title={`${L("customer")}'s decision on ${proposal.code}`} subtitle={`Record what the ${inSentence(L("customer"))} told you, and when.`} size="md" onClose={onClose} label="Record decision" save={() => api.post(`/projects/${projectId}/client-proposals/${proposal.id}/decision`, { decision, decidedOn, note })}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Decision">
          <Select value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}>
            <option value="accepted">Accepted</option>
            <option value="declined">Declined</option>
          </Select>
        </Field>
        <Field label="On">
          <Input type="date" value={decidedOn} max={todayIso()} onChange={(e) => setDecidedOn(e.target.value)} required />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function ProposalsTab({ projectId, openId, setOpenId }: { projectId: string } & Open) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["client-proposals", projectId], queryFn: () => api.get<ClientProposal[]>(`/projects/${projectId}/client-proposals`) });
  const detail = useQuery({ queryKey: ["client-proposal", projectId, openId], queryFn: () => api.get<ClientProposal>(`/projects/${projectId}/client-proposals/${openId}`), enabled: !!openId });
  const [form, setForm] = useState<ClientProposal | "new" | null>(null);
  const [sending, setSending] = useState<ClientProposal | null>(null);
  const [deciding, setDeciding] = useState<ClientProposal | null>(null);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  const p = detail.data;
  return (
    <Card>
      <CardHeader
        title={L("client_proposal", "many")}
        subtitle={`Priced offers to the ${inSentence(L("customer"))}: approved inside the ${inSentence(L("tenant"))}, sent, then the ${inSentence(L("customer"))}'s decision recorded.`}
        actions={
          can("client_proposals", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> New {inSentence(L("client_proposal"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("client_proposal") }, { label: "Valid until" }, { label: "Sent" }, { label: "Lines", right: true }, { label: "Total", right: true }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("client_proposal", "many"))} yet` } : null}
        >
          {rows.map((r) => (
            <Row key={r.id} onClick={() => setOpenId(r.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">
                {r.code} <span className="text-ink">{r.title}</span>
              </td>
              <td className="px-4 py-3 text-muted">{formatDate(r.validUntil)}</td>
              <td className="px-4 py-3 text-muted">{formatDate(r.sentOn)}</td>
              <td className={tdRight}>{r.lineCount}</td>
              <td className={tdRight}>{rupees(r.total)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={r.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {openId && p && (
        <DetailModal
          title={`${p.code} ${p.title}`}
          status={p.status}
          recordType="client_proposal"
          recordId={p.id}
          projectId={projectId}
          onClose={() => setOpenId(null)}
          actions={
            <>
              {p.status === "draft" && can("client_proposals", "delete") && <RemoveButton projectId={projectId} path="client-proposals" id={p.id} onDone={() => setOpenId(null)} />}
              {p.status === "draft" && can("client_proposals", "edit") && <Button onClick={() => setForm(p)}>Edit</Button>}
              {p.status === "draft" && can("client_proposals", "create") && <SubmitButton projectId={projectId} path="client-proposals" id={p.id} />}
              {p.status === "approved" && can("client_proposals", "edit") && (
                <Button variant="primary" onClick={() => setSending(p)}>
                  Mark as sent
                </Button>
              )}
              {p.status === "sent" && can("client_proposals", "edit") && (
                <Button variant="primary" onClick={() => setDeciding(p)}>
                  Record {inSentence(L("customer"))}'s decision
                </Button>
              )}
            </>
          }
        >
          <Facts rows={[["Valid until", formatDate(p.validUntil)], ["Sent", formatDate(p.sentOn)], ["Decided", formatDate(p.decidedOn)], ["Amount", rupees(p.amount)], ["Tax", rupees(p.gst)], ["Total", rupees(p.total)], ["Decision note", p.decisionNote], ["Note", p.note]]} />
          <DataTable head={[{ label: L("boq_item") }, { label: "Quantity", right: true }, { label: "Rate", right: true }, { label: "Tax %", right: true }, { label: "Total", right: true }]}>
            {(p.lines ?? []).map((l) => (
              <Row key={l.id}>
                <td className="px-4 py-3">
                  {l.itemCode} {l.itemName}
                </td>
                <td className={tdRight}>
                  {qty(l.quantity)} {l.unit}
                </td>
                <td className={tdRight}>{rupees(l.rate)}</td>
                <td className={tdRight}>{l.gstPercent ?? "-"}</td>
                <td className={tdRight}>{rupees(l.total)}</td>
              </Row>
            ))}
          </DataTable>
        </DetailModal>
      )}
      {form === "new" && <ProposalForm projectId={projectId} onClose={() => setForm(null)} />}
      {form && form !== "new" && <ProposalForm projectId={projectId} existing={form} onClose={() => setForm(null)} />}
      {sending && <PromptModal title={`Mark ${sending.code} as sent`} subtitle={`The ${inSentence(L("client_proposal"))} went to the ${inSentence(L("customer"))} outside the system; record the day.`} dateLabel="Sent on" label="Mark as sent" onClose={() => setSending(null)} onDone={(sentOn) => api.post(`/projects/${projectId}/client-proposals/${sending.id}/send`, { sentOn })} />}
      {deciding && <DecisionForm projectId={projectId} proposal={deciding} onClose={() => setDeciding(null)} />}
    </Card>
  );
}

// ---------- Client orders ----------

function OrderForm({ projectId, existing, onClose }: { projectId: string; existing?: ClientOrder; onClose: () => void }) {
  const L = useLabels();
  const proposals = useQuery({ queryKey: ["client-proposals", projectId], queryFn: () => api.get<ClientProposal[]>(`/projects/${projectId}/client-proposals`) });
  const [proposalId, setProposalId] = useState(existing?.proposalId ?? "");
  const [reference, setReference] = useState(existing?.reference ?? "");
  const [orderDate, setOrderDate] = useState(existing?.orderDate ?? todayIso());
  const [amount, setAmount] = useState(existing?.amount ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `Record ${inSentence(L("client_order"))}`}
      subtitle={`The work order or purchase order the ${inSentence(L("customer"))} placed.`}
      size="md"
      onClose={onClose}
      save={() => {
        const body = { proposalId: proposalId || undefined, reference, orderDate, amount, note };
        return existing ? api.put(`/projects/${projectId}/client-orders/${existing.id}`, body) : api.post(`/projects/${projectId}/client-orders`, body);
      }}
    >
      <Field label={`${L("client_proposal")} it comes from`} hint={`Only accepted ${inSentence(L("client_proposal", "many"))}`}>
        <Select
          value={proposalId}
          disabled={!!existing}
          onChange={(e) => {
            setProposalId(e.target.value);
            const p = (proposals.data ?? []).find((x) => x.id === e.target.value);
            if (p && !amount) setAmount(p.amount ?? "");
          }}
        >
          <option value="">None</option>
          {(proposals.data ?? []).filter((p) => p.status === "accepted").map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} {p.title}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label={`${L("customer")}'s order number`}>
          <Input value={reference} onChange={(e) => setReference(e.target.value)} required maxLength={80} />
        </Field>
        <Field label="Order date">
          <Input type="date" value={orderDate} max={todayIso()} onChange={(e) => setOrderDate(e.target.value)} required />
        </Field>
        <Field label="Value, before tax">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function OrdersTab({ projectId }: { projectId: string }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["client-orders", projectId], queryFn: () => api.get<ClientOrder[]>(`/projects/${projectId}/client-orders`) });
  const [form, setForm] = useState<ClientOrder | "new" | null>(null);
  const act = useAction();
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  return (
    <Card>
      <CardHeader
        title={L("client_order", "many")}
        subtitle={`${L("client_order", "many")} the ${inSentence(L("customer"))} placed. ${L("client_invoice", "many")} count against an order's value.`}
        actions={
          can("client_orders", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> Record {inSentence(L("client_order"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("client_order") }, { label: `${L("customer")}'s number` }, { label: "Dated" }, { label: "Value", right: true }, { label: "Invoiced", right: true }, { label: "Balance", right: true }, { label: "Status" }, { label: "" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("client_order", "many"))} yet` } : null}
        >
          {rows.map((o) => (
            <Row key={o.id}>
              <td className="px-4 py-3 font-medium">
                {o.code} {o.proposalCode && <span className="font-normal text-muted">from {o.proposalCode}</span>}
              </td>
              <td className="px-4 py-3">{o.reference}</td>
              <td className="px-4 py-3 text-muted">{formatDate(o.orderDate)}</td>
              <td className={tdRight}>{rupees(o.amount)}</td>
              <td className={tdRight}>{rupees(o.billed)}</td>
              <td className={tdRight}>{rupees(o.balance)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={o.status} />
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                {o.status === "active" && can("client_orders", "edit") && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setForm(o)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => act.mutate(() => api.post(`/projects/${projectId}/client-orders/${o.id}/close`, {}))}>
                      Close
                    </Button>
                  </>
                )}
                {o.status === "active" && can("client_orders", "delete") && (
                  <ConfirmButton size="sm" onConfirm={() => act.mutate(() => api.post(`/projects/${projectId}/client-orders/${o.id}/cancel`, {}))}>
                    Cancel
                  </ConfirmButton>
                )}
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {form && <OrderForm projectId={projectId} existing={form === "new" ? undefined : form} onClose={() => setForm(null)} />}
    </Card>
  );
}

/**
 * Proposals to the customer and the orders they placed (ADR 0032). Optional and off the menu: invoices and payments are
 * on each running bill's page, so a link to one is sent there.
 */
export function ClientBillingPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can, sees } = useAccess();
  const search = useSearch({ strict: false }) as ClientSearch;
  const navigate = useNavigate();
  const [tab, setTabState] = useState<ClientTab>(search.tab ?? "proposals");
  const [openId, setOpenId] = useState<string | null>(search.open ?? null);
  const toBills = search.tab === "invoices" || search.tab === "payments";
  const invoices = useQuery({
    queryKey: ["client-invoices", projectId],
    queryFn: () => api.get<ClientInvoice[]>(`/projects/${projectId}/client-invoices`),
    enabled: search.tab === "invoices" && !!search.open,
  });
  const billId = invoices.data?.find((i) => i.id === search.open)?.billId;
  const settled = !(search.tab === "invoices" && search.open) || !invoices.isLoading;
  useEffect(() => {
    if (!toBills || !settled) return;
    if (billId) void navigate({ to: "/projects/$projectId/bills/$billId", params: { projectId, billId }, replace: true });
    else void navigate({ to: "/projects/$projectId/bills", params: { projectId }, replace: true });
  }, [toBills, settled, billId, projectId, navigate]);
  const setTab = (t: ClientTab) => {
    setOpenId(null);
    setTabState(t);
    void navigate({ to: "/projects/$projectId/client-billing", params: { projectId }, search: { tab: t }, replace: true });
  };
  const title = `${L("client_proposal", "many")} and ${inSentence(L("client_order", "many"))}`;
  if (toBills) return <PageLoading />;
  if (!sees("contract_money")) {
    return (
      <Page title={title}>
        <HiddenForRole title={`${title} are amounts your role does not see`} />
      </Page>
    );
  }
  const tabs: [ClientTab, string, boolean][] = [
    ["proposals", L("client_proposal", "many"), can("client_proposals", "view")],
    ["orders", L("client_order", "many"), can("client_orders", "view")],
  ];
  const allowed = tabs.filter(([, , ok]) => ok);
  const current = allowed.some(([t]) => t === tab) ? tab : allowed[0]?.[0];
  return (
    <Page title={title} subtitle={`Optional: what is offered to the ${inSentence(L("customer"))} before work is agreed, and what they ordered.`}>
      {!current ? (
        <HiddenForRole title="Your role has no access to these" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Segmented value={current} onChange={setTab} options={allowed.map(([value, label]) => ({ value, label }))} />
          </div>
          {current === "proposals" && <ProposalsTab projectId={projectId} openId={openId} setOpenId={setOpenId} />}
          {current === "orders" && <OrdersTab projectId={projectId} />}
        </>
      )}
    </Page>
  );
}
