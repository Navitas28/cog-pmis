import { decimal } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, ProgressBar } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { DataTable, qty, Row, rupees, StatusBadge, tdRight } from "./order-ui";
import type { ProgressReportOrder, VendorScope } from "./types";

/** Per vendor, which BOQ items they are ordered for, against the budget. */
export function VendorScopeTab({ projectId }: { projectId: string }) {
  const L = useLabels();
  const scope = useQuery({ queryKey: ["vendor-scope", projectId], queryFn: () => api.get<VendorScope[]>(`/projects/${projectId}/vendor-scope`) });
  if (scope.isLoading) return <PageLoading />;
  if (scope.error) return <ErrorNote error={scope.error} />;
  const vendors = scope.data!;
  return (
    <Card>
      <CardHeader
        title={`${L("vendor")} scope`}
        subtitle={`What each ${inSentence(L("vendor"))} is ordered for, by ${inSentence(L("boq_item"))}, against the item's budget. ${L("vendor_order", "many")} that are cancelled are left out.`}
      />
      <CardBody className="space-y-6 pt-2">
        {vendors.length === 0 && (
          <EmptyState
            title={`No ${inSentence(L("vendor_order", "many"))} yet`}
            body={`Scope fills in as ${inSentence(L("vendor_order", "many"))} are placed against ${inSentence(L("boq_item", "many"))}.`}
          />
        )}
        {vendors.map((v) => (
          <div key={v.partyId}>
            <p className="mb-2 flex items-baseline justify-between text-sm font-medium">
              <span>{v.vendorName}</span>
              <span className="tabular text-muted">{rupees(v.ordered)} ordered</span>
            </p>
            <DataTable head={[{ label: L("boq_item") }, { label: L("vendor_order", "many"), right: true }, { label: "Ordered quantity", right: true }, { label: "Budget quantity", right: true }, { label: "Ordered", right: true }, { label: "Budget", right: true }]}>
              {v.items.map((i) => {
                const over = i.budget !== null && i.ordered !== null && decimal.cmp(i.ordered, i.budget) > 0;
                return (
                  <Row key={i.boqItemId}>
                    <td className="px-4 py-3">
                      {i.itemCode} {i.itemName}
                    </td>
                    <td className={tdRight}>{i.orders}</td>
                    <td className={tdRight}>
                      {qty(i.orderedQty)} {i.unit}
                    </td>
                    <td className={tdRight}>{qty(i.budgetQty)}</td>
                    <td className={cn(tdRight, over && "font-medium text-bad")}>{rupees(i.ordered)}</td>
                    <td className={tdRight}>{rupees(i.budget)}</td>
                  </Row>
                );
              })}
            </DataTable>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

/** How far each sent order is: share of value received or executed, and days late. */
export function VendorProgressTab({ projectId }: { projectId: string }) {
  const L = useLabels();
  const report = useQuery({ queryKey: ["vendor-progress-report", projectId], queryFn: () => api.get<ProgressReportOrder[]>(`/projects/${projectId}/vendor-progress-report`) });
  if (report.isLoading) return <PageLoading />;
  if (report.error) return <ErrorNote error={report.error} />;
  const orders = report.data!;
  return (
    <Card>
      <CardHeader
        title={`${L("vendor")} ${inSentence(L("progress"))} report`}
        subtitle={`Sent ${inSentence(L("vendor_order", "many"))}: what was received or executed against what was ordered, and how late each one is.`}
      />
      <CardBody className="space-y-6 pt-2">
        {orders.length === 0 && <EmptyState title={`No sent ${inSentence(L("vendor_order", "many"))} yet`} />}
        {orders.map((o) => (
          <div key={o.orderId}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-sm">
              <p className="font-medium">
                {o.orderCode} <span className="font-normal text-muted">{o.vendorName}</span> <StatusBadge status={o.status} />
              </p>
              <div className="flex w-72 items-center gap-3">
                <ProgressBar value={o.progress} />
                <span className="tabular w-10 text-right">{o.progress}%</span>
              </div>
              <p className={cn("text-[0.8125rem]", o.delayDays > 0 ? "font-medium text-bad" : "text-muted")}>{o.dueDate ? `Due ${formatDate(o.dueDate)}${o.delayDays > 0 ? `, ${o.delayDays} days late` : ""}` : "No due date"}</p>
            </div>
            <DataTable head={[{ label: "Line" }, { label: "Ordered", right: true }, { label: "Received", right: true }, { label: "Executed", right: true }]}>
              {o.lines.map((l) => (
                <Row key={l.id}>
                  <td className="px-4 py-3">{l.description}</td>
                  <td className={tdRight}>
                    {qty(l.quantity)} {l.unit}
                  </td>
                  <td className={tdRight}>{qty(l.receivedQty)}</td>
                  <td className={tdRight}>{qty(l.executed)}</td>
                </Row>
              ))}
            </DataTable>
          </div>
        ))}
      </CardBody>
    </Card>
  );
}
