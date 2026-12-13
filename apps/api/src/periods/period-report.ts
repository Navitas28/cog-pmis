/**
 * Period report (domain model 12.6, ADR 0017): a PDF of one closed period built only from its snapshots, in an
 * internal version (rates, amounts, budget cost, margin) and a customer version (quantities, dates and percentages).
 * Rendered with pdfmake in the API process, no browser. The same snapshot always gives the same bytes: the document
 * carries the close time as its creation date and nothing that depends on when it is generated.
 */
import { createRequire } from "node:module";
import path from "node:path";
import pdfmake from "pdfmake";
import { SENSITIVITY_TAGS, type SensitivityTag } from "@pmis/shared";
import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { clamp01, weightedPercent } from "./activity-figures";
import type { ReviewStatus } from "./period-math";
import type { ActivityFigures } from "./periods";

export const REPORT_VERSIONS = ["internal", "customer"] as const;
export type ReportVersion = (typeof REPORT_VERSIONS)[number];

/** One allocation's frozen figures with its item and place, as the report lists it. */
export interface ReportItem {
  itemCode: string;
  itemName: string;
  unit: string | null;
  /** Location name with its parents, layer and chainage range, already in the project's words. */
  location: string;
  allocated: number;
  rate: number | null;
  budgetRate: number | null;
  plan: number;
  planCumulative: number;
  /** Planned before the period and not done by its start. */
  carriedOver: number;
  /** The effective target: the one frozen at close, else the proposed one (plan plus carried-over work). */
  target: number;
  achieved: number;
  cumulative: number;
  measured: number | null;
  status: ReviewStatus;
  reason: string | null;
  recoveryAction: string | null;
}

export interface PeriodReportModel {
  projectCode: string;
  projectName: string;
  customerName: string | null;
  /** "November 2026", or the dates of a period that is not a calendar month. */
  periodTitle: string;
  start: string;
  end: string;
  closedAt: string;
  thresholdPct: number;
  /** Label helper with the project's terminology (ADR 0003). */
  label: (key: string, form?: "one" | "many") => string;
  /** Every allocation of the project; the report lists those with work in the period, and weighs shares over all. */
  items: ReportItem[];
  activities: ActivityFigures[];
}

// ---------- fonts ----------

const fontDir = path.join(path.dirname(createRequire(__filename).resolve("pdfmake/package.json")), "fonts", "Roboto");
pdfmake.setFonts({
  Roboto: {
    normal: path.join(fontDir, "Roboto-Regular.ttf"),
    bold: path.join(fontDir, "Roboto-Medium.ttf"),
    italics: path.join(fontDir, "Roboto-Italic.ttf"),
    bolditalics: path.join(fontDir, "Roboto-MediumItalic.ttf"),
  },
});
// Reports embed nothing from outside: no URLs, and only the bundled font files from disk.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p) => path.resolve(p).startsWith(fontDir));

// ---------- formatting ----------

const qtyFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n: number | null) => (n === null ? "-" : qtyFmt.format(Math.abs(n) < 5e-4 ? 0 : n));
const money = (n: number | null) => (n === null ? "-" : moneyFmt.format(Math.abs(n) < 0.005 ? 0 : n));
const pct = (n: number | null) => (n === null ? "-" : `${n.toFixed(1)}%`);
export const reportDate = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "-";

const VIOLET = "#6D28D9";
const INK = "#1F2937";
const MUTED = "#6B7280";
const LINE = "#E5E7EB";
const HEAD_FILL = "#F5F3FF";

// ---------- figures ----------

/** Value-weighted share of the allocations' quantities, in percent. Null when the figure is not frozen on any item. */
function weightedShare(items: ReportItem[], pick: (i: ReportItem) => number | null): number | null {
  const scoped = items.filter((i) => i.allocated > 0);
  if (!scoped.some((i) => pick(i) !== null)) return null;
  return weightedPercent(scoped.map((i) => ({ share: clamp01((pick(i) ?? 0) / i.allocated), value: i.allocated * (i.rate ?? 0) })));
}

const EPS = 1e-6;
/** A label inside a sentence: lower case, except all-capital abbreviations such as BOQ (like inSentence on the web). */
const lower = (label: string) => label.replace(/\b[A-Z][a-z]+\b/g, (w) => w.toLowerCase());
const sum = (items: ReportItem[], f: (i: ReportItem) => number) => items.reduce((s, i) => s + f(i), 0);

// ---------- document ----------

const th = (text: string, right = false): TableCell => ({ text, style: "th", alignment: right ? "right" : "left" });
const td = (text: string, right = false, extra: Record<string, unknown> = {}): TableCell => ({ text, alignment: right ? "right" : "left", ...extra });

const tableLayout = {
  hLineWidth: (i: number) => (i === 0 ? 0 : 0.5),
  vLineWidth: () => 0,
  hLineColor: () => LINE,
  fillColor: (row: number) => (row === 0 ? HEAD_FILL : null),
  paddingLeft: () => 4,
  paddingRight: () => 4,
  paddingTop: () => 3,
  paddingBottom: () => 3,
};

/** A section heading with its note. Marked as a headline, so it moves to the next page rather than end one. */
function section(title: string, note?: string): Content {
  return { stack: [{ text: title, style: "h2" }, ...(note ? [{ text: note, style: "note" } as Content] : [])], headlineLevel: 1 };
}

/** Room a heading needs below it on the page (its first table rows), in points. */
const KEEP_WITH_HEADING = 90;

/** Key figures as a two-column table of label and value. */
function keyFigures(rows: [string, string][]): Content {
  return {
    table: { widths: [190, 110], body: rows.map(([k, v]) => [td(k, false, { color: MUTED }), td(v, true, { bold: true })]) },
    layout: { ...tableLayout, fillColor: () => null, hLineWidth: (i: number) => (i === 0 ? 0 : 0.5) },
    margin: [0, 0, 0, 4],
  };
}

/** A section heading over its key figures, as one block that never splits. */
function figuresBlock(title: string, note: string, rows: [string, string][]): Content {
  return { stack: [{ text: title, style: "h2" }, { text: note, style: "note" }, keyFigures(rows)], unbreakable: true };
}

/**
 * Builds the document of a period report. The customer version is built from a copy without rates, so it cannot show
 * money. The internal version shows only the money the reader's role sees (ADR 0019): it needs contract rates and
 * amounts; budget cost and margin appear only with those tags, and the copy it is built from has no budget rates
 * without the cost tag.
 */
export function periodReportDocument(input: PeriodReportModel, version: ReportVersion, fields: readonly SensitivityTag[] = SENSITIVITY_TAGS): TDocumentDefinitions {
  const internal = version === "internal" && fields.includes("contract_money");
  const showCost = internal && fields.includes("cost");
  const showMargin = showCost && fields.includes("margin");
  const m: PeriodReportModel = { ...input, items: input.items.map((i) => ({ ...i, rate: internal ? i.rate : null, budgetRate: showCost ? i.budgetRate : null })) };
  const L = m.label;
  // Progress shares are weighted by contract value in both versions; the weights never appear in the document.
  const weightOf = input.items;
  const share = (pick: (i: ReportItem) => number | null) => weightedShare(weightOf, pick);
  const listed = m.items.filter((i) => i.plan > EPS || i.carriedOver > EPS || i.target > EPS || Math.abs(i.achieved) > EPS || i.reason);
  const behind = listed.filter((i) => i.status === "behind");
  const versionName = internal ? "Internal version" : `${L("customer")} version`;

  const progress: [string, string][] = [
    [`Planned by ${reportDate(m.end)}`, pct(share((i) => i.planCumulative))],
    [`Done by ${reportDate(m.end)}`, pct(share((i) => i.cumulative))],
    ["Done in this period", pct(share((i) => i.achieved))],
    [`Measured by ${reportDate(m.end)}`, pct(share((i) => i.measured))],
    [`${L("boq_item", "many")} behind ${lower(L("target"))} by more than ${m.thresholdPct}%`, String(behind.length)],
  ];
  const at = (i: ReportItem, q: number | null, r: number | null) => (q === null || r === null ? 0 : q * r);
  const achievedAmount = sum(m.items, (i) => at(i, i.achieved, i.rate));
  const achievedCost = sum(m.items, (i) => at(i, i.achieved, i.budgetRate));
  const moneyFigures: [string, string][] = [
    ["Plan amount in period", money(sum(m.items, (i) => at(i, i.plan, i.rate)))],
    [`${L("target")} amount`, money(sum(m.items, (i) => at(i, i.target, i.rate)))],
    ["Achieved amount", money(achievedAmount)],
    ...(showCost ? [["Budget cost of achieved", money(achievedCost)] as [string, string]] : []),
    ...(showMargin ? [["Margin on achieved", money(achievedAmount - achievedCost)] as [string, string]] : []),
    [`Measured amount by ${reportDate(m.end)}`, m.items.some((i) => i.measured !== null) ? money(sum(m.items, (i) => at(i, i.measured, i.rate))) : "-"],
  ];

  const activityTable: Content = {
    table: {
      headerRows: 1,
      widths: [34, "*", 52, 52, 52, 56, 34, 42, 40, 40, 44],
      body: [
        [th("WBS"), th(L("activity")), th("Planned start"), th("Planned finish"), th("Actual start"), th("Finish"), th("Delay (days)", true), th("Planned by end", true), th("Done in period", true), th("Done by end", true), th("Measured", true)],
        ...m.activities.map((a) => {
          const finish = a.actualFinish ? reportDate(a.actualFinish) : a.projectedFinish ? `${reportDate(a.projectedFinish)} (projected)` : "-";
          const style = a.isSummary ? { bold: true } : {};
          return [
            td(a.wbs, false, style),
            td(a.name, false, style),
            td(reportDate(a.plannedStart)),
            td(reportDate(a.plannedFinish)),
            td(reportDate(a.actualStart)),
            td(finish),
            td(a.delayDays === null ? "-" : String(a.delayDays), true, a.delayDays !== null && a.delayDays > 0 ? { color: "#B91C1C" } : {}),
            td(pct(a.plannedPercent), true),
            td(pct(a.achievedPercent), true),
            td(pct(a.donePercent), true),
            td(pct(a.measuredPercent), true),
          ];
        }),
      ],
    },
    layout: tableLayout,
  };

  const itemHead = [
    th("Code"),
    th(L("boq_item")),
    th(L("location")),
    th("Unit"),
    th("Plan", true),
    th("Carried over", true),
    th(L("target"), true),
    th("Achieved", true),
    th("Done by end", true),
    th("Measured", true),
  ];
  const itemCells = (i: ReportItem) => [
    td(i.itemCode),
    td(i.itemName),
    td(i.location),
    td(i.unit ?? ""),
    td(qty(i.plan), true),
    td(qty(i.carriedOver), true),
    td(qty(i.target), true),
    td(qty(i.achieved), true, i.status === "behind" ? { color: "#B91C1C" } : {}),
    td(qty(i.cumulative), true),
    td(qty(i.measured), true),
  ];
  const itemTable: Content = internal
    ? {
        table: {
          headerRows: 1,
          widths: [30, "*", 80, 26, 42, 42, 42, 42, 46, 46, 44, 58, ...(showCost ? [58] : []), ...(showMargin ? [54] : [])],
          body: [
            [...itemHead, th("Rate", true), th("Achieved amount", true), ...(showCost ? [th("Budget cost", true)] : []), ...(showMargin ? [th("Margin", true)] : [])],
            ...listed.map((i) => {
              const amount = at(i, i.achieved, i.rate);
              const cost = at(i, i.achieved, i.budgetRate);
              return [
                ...itemCells(i),
                td(money(i.rate), true),
                td(money(amount), true),
                ...(showCost ? [td(i.budgetRate === null ? "-" : money(cost), true)] : []),
                ...(showMargin ? [td(i.budgetRate === null ? "-" : money(amount - cost), true)] : []),
              ];
            }),
            [
              { text: "Total", colSpan: 11, bold: true },
              ...Array.from({ length: 10 }, () => ({ text: "" })),
              td(money(achievedAmount), true, { bold: true }),
              ...(showCost ? [td(money(achievedCost), true, { bold: true })] : []),
              ...(showMargin ? [td(money(achievedAmount - achievedCost), true, { bold: true })] : []),
            ] as TableCell[],
          ],
        },
        layout: tableLayout,
      }
    : { table: { headerRows: 1, widths: [34, "*", 120, 30, 50, 50, 50, 50, 56, 56], body: [itemHead, ...listed.map(itemCells)] }, layout: tableLayout };

  const varianceTable: Content = {
    table: {
      headerRows: 1,
      widths: internal ? [34, "*", 100, 46, 46, 46, 110, 150] : [34, "*", 140, 50, 50, 50, 150],
      body: [
        // Recovery actions are free text written for the team, so only the internal version carries them.
        [th("Code"), th(L("boq_item")), th(L("location")), th(L("target"), true), th("Achieved", true), th("Short by", true), th(L("variance_reason")), ...(internal ? [th(L("recovery_action"))] : [])],
        ...behind.map((i) => [
          td(i.itemCode),
          td(i.itemName),
          td(i.location),
          td(qty(i.target), true),
          td(qty(i.achieved), true),
          td(qty(i.target - i.achieved), true),
          td(i.reason ?? "Not reviewed yet", false, i.reason ? {} : { color: MUTED, italics: true }),
          ...(internal ? [td(i.recoveryAction ?? "-")] : []),
        ]),
      ],
    },
    layout: tableLayout,
  };

  const content: Content[] = [
    { text: `${L("period_review")} - ${m.periodTitle}`, style: "h1" },
    { text: `${m.projectName} (${m.projectCode})`, style: "subtitle" },
    {
      text: [
        m.customerName ? `${L("customer")}: ${m.customerName}    ` : "",
        `${L("period")}: ${reportDate(m.start)} to ${reportDate(m.end)}    `,
        `Closed on ${reportDate(m.closedAt)}    `,
        { text: versionName, bold: true, color: VIOLET },
      ],
      style: "meta",
    },
    { text: "Every figure is frozen at period close. Entries recorded later never change this report.", style: "note", margin: [0, 2, 0, 8] },
    {
      columns: [
        figuresBlock("Progress", `Shares of all allocated work, weighted across ${lower(L("boq_item", "many"))}. Measured is from the approved ${lower(L("measurement_book"))}.`, progress),
        internal ? figuresBlock("Money", showCost ? "At the rates and budget rates frozen at close." : "At the rates frozen at close.", moneyFigures) : { text: "" },
      ],
      columnGap: 40,
    },
    section(L("activity", "many"), "Dates as they stood at the end of the period. Planned dates are from the baseline the period opened with."),
    m.activities.length ? activityTable : { text: `No ${lower(L("activity", "many"))} in this snapshot.`, style: "note" },
    section(`${L("boq_item", "many")} with work in the period`, `Quantities in each item's unit. Carried over was planned before the period and not done by its start; the ${lower(L("target"))} includes it unless changed. Achieved is what was recorded in the period; measured is by ${reportDate(m.end)}.`),
    listed.length ? itemTable : { text: "Nothing was planned or done in this period.", style: "note" },
    section(
      `Behind ${lower(L("target"))}`,
      `${L("boq_item", "many")} short of their ${lower(L("target"))} by more than ${m.thresholdPct}%, with the ${lower(L("variance_reason"))}${internal ? ` and the ${lower(L("recovery_action"))}` : ""} recorded at review.`,
    ),
    behind.length ? varianceTable : { text: `Nothing fell behind ${lower(L("target"))}.`, style: "note" },
  ];

  return {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [32, 32, 32, 40],
    info: {
      title: `${L("period_review")} - ${m.projectName} - ${m.periodTitle} (${versionName})`,
      subject: versionName,
      creator: "Cognecto PMIS",
      producer: "Cognecto PMIS",
      creationDate: new Date(m.closedAt),
    },
    content,
    pageBreakBefore: (node) => node.headlineLevel === 1 && node.startPosition.top > node.startPosition.pageInnerHeight + 32 - KEEP_WITH_HEADING,
    footer: (page: number, pages: number) => ({
      columns: [
        { text: `${m.projectName} - ${m.periodTitle} - ${versionName}`, color: MUTED },
        { text: `Page ${page} of ${pages}`, alignment: "right", color: MUTED },
      ],
      margin: [32, 12, 32, 0],
      fontSize: 7.5,
    }),
    defaultStyle: { font: "Roboto", fontSize: 8, color: INK, lineHeight: 1.15 },
    styles: {
      h1: { fontSize: 17, bold: true, color: INK },
      subtitle: { fontSize: 11, color: INK, margin: [0, 2, 0, 4] },
      meta: { fontSize: 8.5, color: MUTED },
      h2: { fontSize: 11, bold: true, color: VIOLET, margin: [0, 12, 0, 2] },
      note: { fontSize: 7.5, color: MUTED, margin: [0, 0, 0, 5] },
      th: { bold: true, fontSize: 7.5, color: "#4C1D95" },
    },
  };
}

/** Renders a period report to PDF bytes. */
export async function renderPeriodReport(model: PeriodReportModel, version: ReportVersion, fields: readonly SensitivityTag[] = SENSITIVITY_TAGS): Promise<Buffer> {
  return pdfmake.createPdf(periodReportDocument(model, version, fields)).getBuffer();
}
