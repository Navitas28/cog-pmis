/**
 * Snag report (domain model 15.1): the list a team hands to a vendor or the customer. A PDF with summary tiles and, per
 * snag, the photos of the defect beside the photos of the fix; or the same list as an Excel sheet. No money in either.
 */
import { SNAG_RESOLUTION_NAMES, SNAG_STATUS_NAMES } from "@pmis/shared";
import ExcelJS from "exceljs";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import { pdfmake } from "../common/pdf";
import type { SnagRow, SnagSummary } from "./snags.service";

export interface SnagReportModel {
  company: string;
  projectName: string;
  projectCode: string;
  /** Today at the site, YYYY-MM-DD. */
  date: string;
  timezone: string;
  summary: SnagSummary;
  snags: SnagRow[];
  /** Label helper with the project's terminology (ADR 0003). */
  label: (key: string, form?: "one" | "many") => string;
}

export type SnagReportPhotos = Map<string, { before: string[]; after: string[] }>;

const INK = "#1F2937";
const MUTED = "#6B7280";
const LINE = "#E5E7EB";

const day = (isoDate: string | null) => (isoDate ? new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "-");
/** The calendar day of an instant at the site. */
const siteDay = (instant: string | null, timeZone: string) => (instant ? new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(instant)) : null);

const place = (s: SnagRow) => (s.spot ? `${s.locationName}, ${s.spot}` : s.locationName);
const statusOf = (s: SnagRow) => (s.resolution === "not_applicable" ? `${SNAG_STATUS_NAMES[s.status]} (${SNAG_RESOLUTION_NAMES.not_applicable.toLowerCase()})` : SNAG_STATUS_NAMES[s.status]);

function tile(label: string, value: number, fill: string): Content {
  return {
    table: { widths: ["*"], body: [[{ stack: [{ text: String(value), fontSize: 18, bold: true }, { text: label, color: MUTED }], fillColor: fill, alignment: "center", margin: [0, 6, 0, 6] }]] },
    layout: "noBorders",
  };
}

function photos(urls: string[], caption: string): Content {
  const stack: Content[] = [];
  if (urls[0]) stack.push({ image: urls[0], fit: [118, 96], alignment: "center" });
  if (urls.length > 1) stack.push({ columns: urls.slice(1).map((u) => ({ image: u, fit: [36, 30], width: 38 })), columnGap: 2, margin: [0, 3, 0, 0] });
  stack.push({ text: urls.length ? caption : `No ${caption.toLowerCase()}`, color: MUTED, fontSize: 7.5, alignment: "center", margin: [0, 3, 0, 0] });
  return { stack };
}

const fact = (name: string, value: string): Content => ({ text: [{ text: `${name}: `, color: MUTED }, value] });

export function snagReportDocument(model: SnagReportModel, images: SnagReportPhotos): TDocumentDefinitions {
  const { summary, snags, timezone, label } = model;
  const cards: Content[] = snags.map((s) => {
    const p = images.get(s.id) ?? { before: [], after: [] };
    const facts: Content[] = [
      { text: [{ text: s.title, bold: true, fontSize: 11 }, { text: `  ${s.code}`, color: MUTED }] },
      ...(s.description ? [{ text: s.description, margin: [0, 1, 0, 2] } as Content] : []),
      fact(label("location"), place(s)),
      fact("Raised by", `${s.createdBy?.name ?? "-"} on ${day(siteDay(s.createdAt, timezone))}${s.raisedFor === "customer" ? `, for the ${label("customer").toLowerCase()}` : ""}`),
      ...(s.party || s.assignee ? [fact("To be fixed by", [s.party?.name, s.assignee?.name].filter(Boolean).join(", "))] : []),
      fact("Expected date of closure", day(s.dueDate)),
      fact("Status", `${statusOf(s)}${s.overdue ? ", overdue" : ""}`),
      ...(s.resolvedAt ? [fact("Resolution date", day(siteDay(s.resolvedAt, timezone))), fact("Resolution remarks", s.resolutionRemarks ?? "-")] : []),
    ];
    return {
      table: { widths: [120, "*", 120], body: [[photos(p.before, "Photos of the defect"), { stack: facts }, photos(p.after, "Photos of the fix")]] },
      // One snag is never split across two pages.
      unbreakable: true,
      layout: { hLineWidth: (i: number) => (i === 1 ? 0.5 : 0), vLineWidth: () => 0, hLineColor: () => LINE, paddingTop: () => 8, paddingBottom: () => 8, paddingLeft: () => 4, paddingRight: () => 4 },
    } as Content;
  });
  return {
    pageSize: "A4",
    pageMargins: [32, 32, 32, 40],
    info: { title: `${label("snag")} report - ${model.projectName}`, author: model.company },
    defaultStyle: { font: "Roboto", fontSize: 8.5, color: INK },
    footer: (page: number, pages: number) => ({ text: `${model.company} - ${model.projectCode} - page ${page} of ${pages}`, alignment: "center", color: MUTED, fontSize: 7.5, margin: [0, 14, 0, 0] }),
    content: [
      { columns: [{ text: model.company, bold: true, fontSize: 13 }, { text: `${label("snag")} report`, bold: true, fontSize: 16, alignment: "right" }] },
      {
        columns: [{ text: `${label("project")}: ${model.projectName} (${model.projectCode})` }, { text: `Date: ${day(model.date)}`, alignment: "right" }],
        margin: [0, 8, 0, 10],
      },
      {
        columns: [
          tile(`All ${label("snag", "many").toLowerCase()}`, summary.total, "#EDE9FE"),
          tile(SNAG_STATUS_NAMES.open, summary.open, "#FFEDD5"),
          tile(SNAG_STATUS_NAMES.resolved, summary.resolved, "#FEF3C7"),
          tile(SNAG_STATUS_NAMES.closed, summary.closed, "#CCFBF1"),
        ],
        columnGap: 8,
        margin: [0, 0, 0, 8],
      },
      ...(cards.length ? cards : [{ text: `No ${label("snag", "many").toLowerCase()} to report.`, color: MUTED, margin: [0, 20, 0, 0] } as Content]),
    ],
  };
}

export async function renderSnagReport(model: SnagReportModel, images: SnagReportPhotos): Promise<Buffer> {
  return pdfmake.createPdf(snagReportDocument(model, images)).getBuffer();
}

export async function renderSnagWorkbook(model: SnagReportModel): Promise<Buffer> {
  const { snags, timezone, label } = model;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(label("snag", "many").slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
  const columns: [string, number, (s: SnagRow) => string | number][] = [
    ["No.", 10, (s) => s.code],
    ["Title", 36, (s) => s.title],
    ["Description", 44, (s) => s.description ?? ""],
    [label("location"), 30, (s) => s.locationName],
    ["Exact spot", 22, (s) => s.spot ?? ""],
    ["Raised for", 14, (s) => (s.raisedFor === "customer" ? label("customer") : "Own team")],
    ["Company", 24, (s) => s.party?.name ?? ""],
    ["Assignee", 18, (s) => s.assignee?.name ?? ""],
    ["Raised by", 18, (s) => s.createdBy?.name ?? ""],
    ["Raised on", 13, (s) => day(siteDay(s.createdAt, timezone))],
    ["Expected closure", 16, (s) => day(s.dueDate)],
    ["Status", 18, statusOf],
    ["Overdue", 9, (s) => (s.overdue ? "Yes" : "")],
    ["Resolution date", 15, (s) => day(siteDay(s.resolvedAt, timezone))],
    ["Resolution remarks", 40, (s) => s.resolutionRemarks ?? ""],
    ["Closed by", 18, (s) => s.closedBy?.name ?? ""],
    ["Closed on", 13, (s) => day(siteDay(s.closedAt, timezone))],
    ["Photos", 8, (s) => s.photoCount],
  ];
  ws.columns = columns.map(([header, width]) => ({ header, width }));
  ws.getRow(1).font = { bold: true };
  for (const s of snags) ws.addRow(columns.map(([, , value]) => value(s)));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
