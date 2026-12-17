import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Page } from "@/components/Page";
import { HiddenForRole, Segmented } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { inSentence, useLabels } from "@/lib/labels";
import { ExpensesTab, VendorInvoicesTab, VendorPaymentsTab } from "./InvoicesTab";
import { VendorOrdersTab } from "./OrdersTab";
import { PurchaseRequestsTab, VendorProposalsTab } from "./RequestsTab";
import { VendorProgressTab, VendorScopeTab } from "./ScopeTab";

export const ORDER_TABS = ["requests", "proposals", "orders", "invoices", "payments", "expenses", "scope", "progress"] as const;
export type OrderTab = (typeof ORDER_TABS)[number];

export interface OrderSearch {
  tab?: OrderTab;
  /** Record opened in its modal. */
  open?: string;
  thread?: string;
}
export const validateOrderSearch = (s: Record<string, unknown>): OrderSearch => ({
  tab: ORDER_TABS.find((t) => t === s.tab),
  open: typeof s.open === "string" ? s.open : undefined,
  thread: typeof s.thread === "string" ? s.thread : undefined,
});

/**
 * The Order stage (buy side, ADR 0032): purchase requests, vendor proposals, orders, invoices, payments, other
 * expenses, vendor scope and the progress report. Vendors do not bid or sign in; staff record their documents.
 */
export function OrderStagePage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can } = useAccess();
  const search = useSearch({ strict: false }) as OrderSearch;
  const navigate = useNavigate();
  const [tab, setTabState] = useState<OrderTab>(search.tab ?? "requests");
  const [openId, setOpenId] = useState<string | null>(search.open ?? null);
  const setTab = (t: OrderTab) => {
    setOpenId(null);
    setTabState(t);
    void navigate({ to: "/projects/$projectId/order", params: { projectId }, search: { tab: t }, replace: true });
  };
  const allowed: [OrderTab, string, boolean][] = [
    ["requests", L("purchase_request", "many"), can("purchase_requests", "view")],
    ["proposals", L("vendor_proposal", "many"), can("vendor_proposals", "view")],
    ["orders", L("vendor_order", "many"), can("vendor_orders", "view")],
    ["invoices", L("vendor_invoice", "many"), can("vendor_invoices", "view")],
    ["payments", L("vendor_payment", "many"), can("vendor_payments", "view")],
    ["expenses", L("expense", "many"), can("expenses", "view")],
    ["scope", `${L("vendor")} scope`, can("vendor_orders", "view")],
    ["progress", `${L("vendor")} ${inSentence(L("progress"))}`, can("vendor_orders", "view")],
  ];
  const tabs = allowed.filter(([, , ok]) => ok);
  const current = tabs.some(([t]) => t === tab) ? tab : tabs[0]?.[0];
  const props = { projectId, openId, setOpenId };
  return (
    <Page title={L("order_stage")} subtitle={`Buy side: what is needed, what is ordered from ${inSentence(L("vendor", "many"))}, what they bill and what is paid.`}>
      {tabs.length === 0 || !current ? (
        <HiddenForRole title={`Your role has no access to ${inSentence(L("order_stage"))}`} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Segmented value={current} onChange={setTab} options={tabs.map(([value, label]) => ({ value, label }))} />
          </div>
          {current === "requests" && <PurchaseRequestsTab {...props} />}
          {current === "proposals" && <VendorProposalsTab {...props} />}
          {current === "orders" && <VendorOrdersTab {...props} />}
          {current === "invoices" && <VendorInvoicesTab {...props} />}
          {current === "payments" && <VendorPaymentsTab {...props} />}
          {current === "expenses" && <ExpensesTab {...props} />}
          {current === "scope" && <VendorScopeTab projectId={projectId} />}
          {current === "progress" && <VendorProgressTab projectId={projectId} />}
        </>
      )}
    </Page>
  );
}
