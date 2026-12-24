/**
 * Demo statutory approvals (domain model 16.1, ADR 0044): the usual government approvals of a building and a road
 * project, a few with documents in each state. The documents' bytes are small generated PDFs, stored after the seed
 * transaction commits (`storeStatutoryFiles`).
 */
import type { StatutoryApprovalStatus, StatutoryDocumentKind } from "@pmis/shared";
import { statutoryDocumentKey } from "../../storage/keys";
import { StorageService } from "../../storage/storage.service";
import * as s from "../schema";
import { newId } from "../../common/tree";
import { addDays, iso, todayUtc, type Tx } from "./helpers";

interface DemoApproval {
  name: string;
  authority: string;
  status: StatutoryApprovalStatus;
  /** Days from today. */
  dueIn: number;
  note: string;
  referenceNo?: string;
  documents?: { kind: StatutoryDocumentKind; fileName: string; state: "submitted" | "verified" | "rejected"; comment?: string; referenceNo?: string }[];
}

const BUILDING: DemoApproval[] = [
  {
    name: "Building plan sanction",
    authority: "Local planning authority",
    status: "approved",
    dueIn: -120,
    note: "Approved drawing set; comply with conditions",
    referenceNo: "BBMP/BP/2026/0412",
    documents: [
      { kind: "application", fileName: "Building plan application.pdf", state: "verified", referenceNo: "BBMP/BP/2026/0412" },
      { kind: "authority_letter", fileName: "Sanction letter.pdf", state: "verified", comment: "Matches the approved drawing set", referenceNo: "BBMP/BP/2026/0412/SL" },
    ],
  },
  {
    name: "Fire NOC",
    authority: "Fire & Emergency Services",
    status: "in_review",
    dueIn: 20,
    note: "Fire strategy and access compliance",
    referenceNo: "KSFES/NOC/2026/1187",
    documents: [
      { kind: "application", fileName: "Fire NOC application.pdf", state: "verified", referenceNo: "KSFES/NOC/2026/1187" },
      { kind: "supporting", fileName: "Fire strategy report.pdf", state: "submitted" },
    ],
  },
  {
    name: "Environmental consent",
    authority: "State Pollution Control Board",
    status: "in_review",
    dueIn: 30,
    note: "Awaiting scrutiny / response",
    documents: [{ kind: "application", fileName: "Consent to establish form.pdf", state: "rejected", comment: "Wrong form: use the consent to establish form for red category" }],
  },
  { name: "Tree authority permission", authority: "Tree authority", status: "not_submitted", dueIn: -5, note: "Tree survey and mitigation plan" },
  {
    name: "Water & sewer connection",
    authority: "Water utility",
    status: "in_review",
    dueIn: 45,
    note: "Demand / connection estimate",
    documents: [{ kind: "application", fileName: "Water and sewer connection application.pdf", state: "verified" }],
  },
  { name: "Electrical energisation", authority: "Electrical inspectorate / utility", status: "not_due", dueIn: 160, note: "Inspection before energisation" },
  { name: "Occupancy certificate", authority: "Local planning authority", status: "not_due", dueIn: 400, note: "Completion documents and final inspections" },
];

const ROAD: DemoApproval[] = [
  {
    name: "Forest clearance",
    authority: "State forest department",
    status: "approved",
    dueIn: -90,
    note: "Stage II clearance for the ghat stretch",
    documents: [{ kind: "authority_letter", fileName: "Forest clearance order.pdf", state: "verified" }],
  },
  {
    name: "Utility shifting",
    authority: "Electricity and water utilities",
    status: "in_review",
    dueIn: 15,
    note: "Poles and pipelines along the widened stretch",
    documents: [
      { kind: "application", fileName: "Utility shifting proposal.pdf", state: "verified" },
      { kind: "supporting", fileName: "Pole and pipeline survey.pdf", state: "submitted" },
    ],
  },
  {
    name: "Right of way handover",
    authority: "Revenue department",
    status: "submitted",
    dueIn: 10,
    note: "Land acquisition award and possession",
    documents: [{ kind: "application", fileName: "Possession request.pdf", state: "submitted" }],
  },
];

/** The demo registers, by vertical; a test checks that each status matches its documents (domain model 16.1). */
export const DEMO_STATUTORY = { building: BUILDING, road: ROAD } as const;

export interface SeededFile {
  key: string;
  title: string;
}

/** Inserts the demo approvals of a project; returns the files to store once the transaction has committed. */
export async function seedStatutory(
  tx: Tx,
  ctx: { tenantId: string; projectId: string; vertical: "building" | "road"; uploader: string; reviewer: string },
): Promise<SeededFile[]> {
  const today = todayUtc();
  const files: SeededFile[] = [];
  const list = ctx.vertical === "building" ? BUILDING : ROAD;
  for (const [i, a] of list.entries()) {
    const approvalId = newId();
    await tx.insert(s.statutoryApprovals).values({
      id: approvalId,
      tenantId: ctx.tenantId,
      projectId: ctx.projectId,
      name: a.name,
      authority: a.authority,
      status: a.status,
      dueDate: iso(addDays(today, a.dueIn)),
      note: a.note,
      referenceNo: a.referenceNo ?? null,
      approvedOn: a.status === "approved" ? iso(addDays(today, a.dueIn - 10)) : null,
      sortOrder: i + 1,
      createdBy: ctx.uploader,
      updatedBy: ctx.uploader,
    });
    for (const [j, d] of (a.documents ?? []).entries()) {
      const id = newId();
      const key = statutoryDocumentKey(ctx.tenantId, ctx.projectId, approvalId, id, ".pdf");
      const title = `${a.name}: ${d.fileName.replace(/\.pdf$/, "")}`;
      const uploadedAt = addDays(today, a.dueIn - 30 + j);
      const decided = d.state !== "submitted";
      await tx.insert(s.statutoryDocuments).values({
        id,
        tenantId: ctx.tenantId,
        projectId: ctx.projectId,
        approvalId,
        kind: d.kind,
        referenceNo: d.referenceNo ?? null,
        fileName: d.fileName,
        contentType: "application/pdf",
        sizeBytes: demoPdf(title).length,
        storageKey: key,
        status: d.state,
        uploadedBy: ctx.uploader,
        uploadedAt,
        reviewedBy: decided ? ctx.reviewer : null,
        reviewedAt: decided ? addDays(uploadedAt, 2) : null,
        reviewComment: d.comment ?? null,
      });
      files.push({ key, title });
    }
  }
  return files;
}

/** Stores the seeded documents' bytes. A storage that cannot be reached leaves the rows without files, with a warning. */
export async function storeStatutoryFiles(files: SeededFile[]) {
  const storage = new StorageService();
  try {
    for (const f of files) await storage.put(f.key, demoPdf(f.title), "application/pdf");
  } catch (e) {
    console.warn(`Demo approval documents were not stored (${(e as Error).message}); their rows open no file.`);
  }
}

/** A minimal one-page PDF showing `title`. Same input, same bytes, so the stored size matches the row. */
export function demoPdf(title: string): Buffer {
  const text = title.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "-");
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET\nBT /F1 11 Tf 72 690 Td (Demo document generated by the Cognecto PMIS seed.) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
