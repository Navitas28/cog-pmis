import { inSentence } from "@pmis/shared";
/**
 * The daily report as a PDF (domain model 12.5, ADR 0041), rendered with pdfmake in the API process. Quantities and
 * percentages only, no amounts. The customer version leaves out blockers, open hindrances and AI observations.
 */
import type { DailyReport } from "@pmis/shared";
import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { pdfmake } from "../common/pdf";

export const REPORT_VERSIONS = ["internal", "customer"] as const;
export type ReportVersion = (typeof REPORT_VERSIONS)[number];

/** JPEG data URLs of photos by media id (a PDF cannot hold WebP). */
export type ReportImages = Map<string, string>;

const VIOLET = "#6D28D9";
const INK = "#1F2937";
const MUTED = "#6B7280";
const LINE = "#E5E7EB";
const HEAD_FILL = "#F5F3FF";
const qtyFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const qty = (n: number) => qtyFmt.format(Math.abs(n) < 5e-4 ? 0 : n);
const pct = (n: number | null) => (n === null ? "-" : `${n.toFixed(1)}%`);
const signed = (n: number | null, unit: string) => (n === null ? "-" : `${n > 0 ? "+" : ""}${n.toFixed(unit === "pts" ? 1 : 2)} ${unit}`);
export const reportDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const th = (text: string, right = false): TableCell => ({ text, style: "th", alignment: right ? "right" : "left" });
const td = (text: string, right = false, extra: Record<string, unknown> = {}): TableCell => ({ text, alignment: right ? "right" : "left", ...extra });
const layout = {
  hLineWidth: (i: number) => (i === 0 ? 0 : 0.5),
  vLineWidth: () => 0,
  hLineColor: () => LINE,
  fillColor: (row: number) => (row === 0 ? HEAD_FILL : null),
  paddingLeft: () => 4,
  paddingRight: () => 4,
  paddingTop: () => 3,
  paddingBottom: () => 3,
};
const heading = (title: string): Content => ({ text: title, style: "h2", headlineLevel: 1 });

type Label = (key: string, form?: "one" | "many") => string;

export function dailyReportDocument(r: DailyReport, version: ReportVersion, images: ReportImages, label: Label): TDocumentDefinitions {
  const customer = version === "customer";
  const body: Content[] = [];

  body.push({
    table: {
      widths: ["*", "*", "*", "*"],
      body: [
        [th("Achieved to date"), th("Planned to date"), th("Ahead or behind"), th("Done today")],
        [td(pct(r.achievedPercent), false, { bold: true, fontSize: 11 }), td(r.hasPlan ? pct(r.plannedPercent) : "No baseline", false, { bold: true, fontSize: 11 }), td(signed(r.gapPoints, "pts"), false, { bold: true, fontSize: 11 }), td(signed(r.todayPoints, "pts"), false, { bold: true, fontSize: 11 })],
      ],
    },
    layout,
    margin: [0, 0, 0, 6],
  });

  body.push(heading("Work reported today"));
  if (!r.locations.length) body.push({ text: "No progress was reported on this day.", style: "note" });
  else {
    const rows: TableCell[][] = [[th(label("location")), th(label("boq_item")), th("Today", true), th("To date", true), th("Done", true)]];
    for (const l of r.locations) {
      l.items.forEach((i, idx) =>
        rows.push([
          td(idx === 0 ? `${l.parent ? `${l.parent} · ` : ""}${l.name}` : ""),
          td(`${i.itemCode} ${i.itemName}${i.layer ? ` (${label(i.layer)})` : ""}`),
          td(`${qty(i.today)} ${i.unit ?? ""}`.trim(), true, { bold: true }),
          td(`${qty(i.done)} of ${qty(i.allocated)}`, true),
          td(pct(i.percent), true),
        ]),
      );
    }
    body.push({ table: { headerRows: 1, widths: [110, "*", 70, 92, 38], body: rows }, layout });
  }

  if (r.activities.length) {
    body.push(heading(`${label("activity", "many")} worked`));
    body.push({
      table: {
        headerRows: 1,
        widths: [50, "*", 62, 56, 56],
        body: [[th("WBS"), th(label("activity")), th("Moved today", true), th("Done", true), th("Planned", true)], ...r.activities.map((a) => [td(a.code), td(a.name), td(signed(a.todayPoints, "pts"), true), td(pct(a.donePercent), true), td(pct(a.plannedPercent), true)])],
      },
      layout,
    });
    if (r.unlinkedPercent !== null && r.unlinkedPercent > 0) body.push({ text: `${pct(r.unlinkedPercent)} of the allocated work is not linked to any schedule activity, so it counts in progress but not in the activities.`, style: "note" });
  }

  const notes = r.notes.map((n) => ({ ...n, blockers: customer ? null : n.blockers })).filter((n) => n.todayWork || n.blockers || n.tomorrowPlan || n.photos.length);
  const section = (title: string, pick: (n: (typeof notes)[number]) => string | null) => {
    const list = notes.filter((n) => pick(n));
    if (!list.length) return;
    body.push(heading(title));
    for (const n of list) body.push({ text: [{ text: `${n.author?.name ?? "Site team"}: `, bold: true }, { text: pick(n)! }], margin: [0, 0, 0, 3] });
  };
  section("Today's work", (n) => n.todayWork);
  if (!customer) section("Blockers", (n) => n.blockers);
  if (!customer && r.hindrances.length) {
    body.push(heading(`Open ${inSentence(label("hindrance", "many"))}`));
    for (const h of r.hindrances) body.push({ text: `${h.title} (${h.itemCode}, ${h.locationName})${h.dueDate ? `, due ${h.dueDate}` : ""}${h.overdue ? ", overdue" : ""}`, margin: [0, 0, 0, 2] });
  }
  section("Tomorrow's plan", (n) => n.tomorrowPlan);

  if (!customer && r.observations.length) {
    body.push(heading(label("observation", "many")));
    body.push({
      table: { headerRows: 1, widths: ["*", "*", 60, 60], body: [[th(label("location")), th(label("boq_item")), th("AI estimate", true), th("Confidence", true)], ...r.observations.map((o) => [td(o.locationName), td(o.itemCode ?? "-"), td(pct(o.estimatedPercent), true), td(o.confidence.toFixed(2), true)])] },
      layout,
    });
  }

  const pictures: { id: string; caption: string }[] = [
    ...r.notes.flatMap((n) => n.photos.map((p) => ({ id: p.id, caption: n.author?.name ?? "Site team" }))),
    ...r.photos.map((p) => ({ id: p.id, caption: p.caption ?? "" })),
  ].filter((p) => images.has(p.id));
  if (pictures.length) {
    body.push(heading("Photos"));
    for (let i = 0; i < pictures.length; i += 3) {
      body.push({
        columns: pictures.slice(i, i + 3).map((p) => ({ stack: [{ image: images.get(p.id)!, fit: [165, 125] }, { text: p.caption, fontSize: 7, color: MUTED, margin: [0, 2, 0, 0] }] })),
        columnGap: 8,
        margin: [0, 0, 0, 6],
        unbreakable: true,
      });
    }
  }

  return {
    pageSize: "A4",
    pageMargins: [36, 54, 36, 44],
    info: { title: `${label("daily_report")} ${r.date}`, subject: r.project.name },
    header: { text: `${r.project.code} ${r.project.name}`, color: MUTED, fontSize: 7, margin: [36, 24, 36, 0] },
    footer: (page: number, pages: number) => ({ text: `${label("daily_report")} ${r.date} · page ${page} of ${pages}`, alignment: "center", color: MUTED, fontSize: 7, margin: [0, 14, 0, 0] }),
    content: [{ text: label("daily_report"), style: "h1" }, { text: reportDate(r.date), style: "sub" }, ...body],
    defaultStyle: { font: "Roboto", fontSize: 8, color: INK, lineHeight: 1.15 },
    styles: {
      h1: { fontSize: 16, bold: true, color: VIOLET },
      sub: { fontSize: 9, color: MUTED, margin: [0, 2, 0, 8] },
      h2: { fontSize: 10, bold: true, color: VIOLET, margin: [0, 10, 0, 4] },
      th: { bold: true, color: INK },
      note: { color: MUTED, margin: [0, 2, 0, 0] },
    },
  };
}

export async function renderDailyReport(r: DailyReport, version: ReportVersion, images: ReportImages, label: Label): Promise<Buffer> {
  return pdfmake.createPdf(dailyReportDocument(r, version, images, label)).getBuffer();
}
