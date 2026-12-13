import { decimal, FORECAST_BASES, FORECAST_BASIS_LABELS } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { Page } from "@/components/Page";
import { Badge, Card, CardBody, CardHeader, ErrorNote, HiddenForRole, PageLoading, Segmented, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { termsText, useBillName } from "@/features/billing/billing-ui";
import { DataGapBanner, PartialMarker } from "@/features/gaps";
import { BASIS_COLOR } from "./basis";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoney, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ForecastBasis } from "@pmis/shared";
import type { CashForecast, ForecastLine } from "@/lib/types";

const monthLabel = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/**
 * Cash forecast lines (domain model 13.1, ADR 0015): every amount still expected, when, on whose terms, and what it
 * rests on (certified, billed, measured not billed, planned).
 * Inflow is contract money and outflow is cost (ADR 0019): a role sees the side its field visibility covers.
 */
export function CashForecastPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const billName = useBillName();
  const { sees } = useAccess();
  const seesIn = sees("contract_money");
  const seesOut = sees("cost");
  const [chosen, setDirection] = useState<"in" | "out">("in");
  const direction = seesIn && seesOut ? chosen : seesIn ? "in" : "out";
  const [basis, setBasis] = useState<"all" | ForecastBasis>("all");
  const q = useQuery({ queryKey: ["cash-forecast", projectId], queryFn: () => api.get<CashForecast>(`/projects/${projectId}/cash-flow/forecast`), enabled: seesIn || seesOut });
  if (!seesIn && !seesOut) {
    return (
      <Page title={L("cash_forecast")}>
        <HiddenForRole title={`The ${inSentence(L("cash_forecast"))} is amounts your role does not see`} />
      </Page>
    );
  }
  if (q.isLoading) return <PageLoading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const f = q.data!;
  const lines = f.lines.filter((l) => l.direction === direction && (basis === "all" || l.basis === basis));
  const total = decimal.sum(lines.map((l) => l.amount));

  const describe = (l: ForecastLine): { title: string; sub: string } => {
    const s = l.source;
    if (l.kind === "bill") return { title: billName({ number: l.billNumber! }), sub: l.basis === "certified" ? `Certified ${formatDate(l.certificationDate)}` : `Sent, certificate expected ${formatDate(l.certificationDate)}` };
    if (l.kind === "retention_release") {
      const when = l.releaseEvent === "completion" ? "At completion" : "After the defect liability period";
      return { title: l.billNumber ? `${L("retention")} of ${inSentence(billName({ number: l.billNumber }))}` : `${L("retention")} on ${inSentence(L("running_bill", "many"))} not made yet`, sub: when };
    }
    const work = l.workMonth ? `Work in ${monthLabel(l.workMonth)}` : "";
    if (s?.kind === "measured") return { title: `Approved ${inSentence(L("measurement", "many"))}, not billed yet`, sub: `On the next ${inSentence(L("running_bill"))}` };
    if (s?.kind === "reported") return { title: `${L("progress_entry", "many")} not measured yet`, sub: `On the next ${inSentence(L("running_bill"))}` };
    if (s?.kind === "activity") {
      const a = f.activities[s.activityId];
      return { title: a ? `${a.wbs} ${a.name}` : L("activity"), sub: work };
    }
    return { title: `Work on no dated ${inSentence(L("activity"))}`, sub: `${work}, spread to completion` };
  };
  /** Dates and terms of a line in one sentence: "Billed 31 Dec 2026, certified in 10 and paid 45 days later (the contract's terms)". */
  const termsOf = (l: ForecastLine) =>
    l.terms === null || l.kind === "retention_release" || !l.billDate
      ? null
      : `${l.kind === "future_bill" ? "To be billed" : "Billed"} ${formatDate(l.billDate)}; ${l.certificationDays} + ${l.creditDays} days on ${l.terms === "bill" ? "the bill's" : "the contract's"} terms`;
  /** Deductions shown as minus, nothing when they round to less than a rupee. */
  const deduction = (v: string) => (decimal.cmp(decimal.round(v, 0), "0") === 0 ? "-" : `-${formatMoney(v)}`);

  const tiles: { basis: ForecastBasis; tone: "mint" | "blue" | "peach" | "lavender"; sub: string }[] = [
    { basis: "certified", tone: "mint", sub: `Outstanding on certified ${inSentence(L("running_bill", "many"))}` },
    { basis: "billed", tone: "blue", sub: `${L("running_bill", "many")} waiting for certification` },
    { basis: "measured_not_billed", tone: "peach", sub: `Approved ${inSentence(L("measurement", "many"))} for the next ${inSentence(L("running_bill"))}` },
    { basis: "planned", tone: "lavender", sub: "Work reported or still to do" },
  ];
  return (
    <Page
      title={L("cash_forecast")}
      subtitle={`From ${formatDate(f.dataDate)}: each ${inSentence(L("running_bill"))} on its own ${inSentence(L("payment_terms"))}, those not made yet on the contract's, and the work left on its projected dates.`}
    >
      <DataGapBanner area="cash" />
      <div className={cn("grid grid-cols-2 gap-5", seesIn && seesOut ? "xl:grid-cols-5" : "xl:grid-cols-4")}>
        {seesIn &&
          tiles.map((t) => (
            <StatTile key={t.basis} tone={t.tone} label={FORECAST_BASIS_LABELS[t.basis]} value={t.basis === "planned" ? <>{formatMoneyShort(f.totals.inflow[t.basis])}<PartialMarker area="cash" /></> : formatMoneyShort(f.totals.inflow[t.basis])} sub={t.sub} />
          ))}
        {seesOut && <StatTile tone="lavender" label="Outflow planned" value={formatMoneyShort(f.totals.outflow)} sub="Budget cost of work still to do" />}
      </div>

      {seesIn && (
        <Card>
          <CardHeader title="What the forecast applies" subtitle={<Link to="/projects/$projectId/bills" params={{ projectId }} className="text-brand-700 hover:underline">{`Edit the ${inSentence(L("payment_terms"))}`}</Link>} />
          <CardBody className="space-y-1.5 pt-1 text-sm">
            <p>
              <span className="text-muted">{L("running_bill", "many")} not made yet: </span>
              {f.currentTerms ? termsText(f.currentTerms) : `no ${inSentence(L("customer"))} contract yet, so nothing is billed.`}
            </p>
            <p>
              <span className="text-muted">Completion, for {inSentence(L("retention"))} released at completion: </span>
              {formatDate(f.completion)} ({f.completionSource === "projected" ? "projected finish of the schedule" : f.completionSource === "planned" ? "planned finish of the project" : "today, without a schedule or planned end"})
            </p>
            <p className="text-muted">Work is billed at the end of the month it is done in, certified after the certification days and paid after the credit days. Anything already due is expected today.</p>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Forecast lines"
          subtitle={`${lines.length} ${lines.length === 1 ? "line" : "lines"}, ${formatMoney(total)} in all.`}
          actions={
            <div className="flex items-center gap-3">
              {direction === "in" && (
                <div className="w-52">
                  <Dropdown
                    ariaLabel="Forecast basis"
                    value={basis}
                    onChange={setBasis}
                    options={[{ value: "all", label: "All bases" }, ...FORECAST_BASES.map((b) => ({ value: b, label: FORECAST_BASIS_LABELS[b] }))]}
                  />
                </div>
              )}
              {seesIn && seesOut && (
                <Segmented
                  value={direction}
                  onChange={(d) => {
                    setDirection(d);
                    setBasis("all");
                  }}
                  options={[
                    { value: "in", label: "Inflow" },
                    { value: "out", label: "Outflow" },
                  ]}
                />
              )}
            </div>
          }
        />
        <CardBody className="pt-2">
          {lines.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted">Nothing more is expected.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm" aria-label="Forecast lines">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Expected</th>
                    <th className="px-4 py-2.5 font-medium">Basis</th>
                    <th className="w-full px-4 py-2.5 font-medium">Line</th>
                    {direction === "in" && (
                      <>
                        <th className="px-4 py-2.5 text-right font-medium">Gross</th>
                        <th className="px-4 py-2.5 text-right font-medium">{L("retention")}</th>
                        <th className="px-4 py-2.5 text-right font-medium">Advance</th>
                      </>
                    )}
                    <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => {
                    const d = describe(l);
                    const terms = termsOf(l);
                    return (
                      <tr key={`${l.kind}-${l.basis}-${l.billId ?? ""}-${l.source?.kind === "activity" ? l.source.activityId : (l.source?.kind ?? "")}-${l.workMonth ?? ""}-${l.releaseEvent ?? ""}`} className="border-t border-line align-top">
                        <td className="whitespace-nowrap px-4 py-2.5">
                          {formatDate(l.date)}
                          {l.overdue && (
                            <Badge tone="warn" className="ml-2">
                              Overdue
                            </Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <span className="inline-flex items-center gap-2" data-basis={l.basis}>
                            <span className="size-2.5 rounded-full" style={{ background: BASIS_COLOR[l.basis] }} />
                            {FORECAST_BASIS_LABELS[l.basis]}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          {l.billId ? (
                            <Link to="/projects/$projectId/bills/$billId" params={{ projectId, billId: l.billId }} className="font-medium text-brand-700 hover:underline">
                              {d.title}
                            </Link>
                          ) : (
                            <span className="font-medium">{d.title}</span>
                          )}
                          <span className="block text-[0.8125rem] text-muted">{[d.sub, terms].filter(Boolean).join(". ")}</span>
                        </td>
                        {direction === "in" && (
                          <>
                            <td className="tabular whitespace-nowrap px-4 py-2.5 text-right">{formatMoney(l.gross)}</td>
                            <td className="tabular whitespace-nowrap px-4 py-2.5 text-right text-muted">{l.kind === "retention_release" ? "Released" : deduction(l.retention)}</td>
                            <td className="tabular whitespace-nowrap px-4 py-2.5 text-right text-muted">{deduction(l.advanceRecovery)}</td>
                          </>
                        )}
                        <td className="tabular whitespace-nowrap px-4 py-2.5 text-right font-semibold">{formatMoney(l.amount)}</td>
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
