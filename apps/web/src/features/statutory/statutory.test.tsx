import type { StatutoryApproval, StatutoryDocument } from "@pmis/shared";
import type { Action } from "@pmis/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordTarget } from "@/features/collaboration/records";
import { makeMe, renderAt } from "@/test/render";
import { ApprovalDocuments, changedFields, StatutoryApprovalsPage, statutoryKpis, validateStatutorySearch } from "./StatutoryApprovalsPage";

afterEach(() => vi.unstubAllGlobals());

const PROJECT = "p1";
const approval: StatutoryApproval = {
  id: "a1",
  name: "Fire NOC",
  authority: "Fire department",
  status: "submitted",
  dueDate: "2030-01-01",
  note: null,
  referenceNo: null,
  approvedOn: null,
  validUntil: null,
  sortOrder: 0,
  documents: { submitted: 2, verified: 1, rejected: 0 },
  updatedAt: "2026-12-01T00:00:00Z",
};
const doc = (id: string, uploader: string): StatutoryDocument => ({
  id,
  approvalId: "a1",
  kind: "application",
  referenceNo: null,
  fileName: `${id}.pdf`,
  contentType: "application/pdf",
  sizeBytes: 2048,
  status: "submitted",
  uploadedBy: { id: uploader, name: uploader === "i1" ? "Asha Rao" : "Ravi" },
  uploadedAt: "2026-12-01T10:00:00Z",
  reviewedBy: null,
  reviewedAt: null,
  reviewComment: null,
  replacesId: null,
  replacedBy: null,
});

/** The signed-in person (identity i1) with the given actions on the statutory module. */
const meWith = (actions: Action[]) => {
  const me = makeMe({ role: "site_engineer" });
  me.access.permissions = { statutory: actions };
  return me;
};

const renderPage = (actions: Action[], approvals: StatutoryApproval[] = [approval]) =>
  renderAt({
    ui: () => <StatutoryApprovalsPage />,
    path: "/projects/$projectId/statutory",
    url: `/projects/${PROJECT}/statutory`,
    me: meWith(actions),
    data: [[["statutory", PROJECT], approvals]],
  });
const empty: StatutoryApproval = { ...approval, id: "a2", name: "Tree permission", status: "not_submitted", documents: { submitted: 0, verified: 0, rejected: 0 } };

const renderDocs = (actions: Action[], docs: StatutoryDocument[] = [doc("own", "i1"), doc("theirs", "i2")], status: StatutoryApproval["status"] = "submitted") =>
  renderAt({
    ui: () => <ApprovalDocuments projectId={PROJECT} approvalId="a1" status={status} />,
    path: "/",
    url: "/",
    me: meWith(actions),
    data: [[["statutory", PROJECT, "a1", "documents"], docs]],
  });

describe("statutory approvals page", () => {
  it("shows the register and the review queue to a view-only role, without Add", async () => {
    const html = await renderPage(["view"]);
    expect(html).toContain("Fire NOC");
    expect(html).toContain("2 statutory documents waiting for verification");
    expect(html).not.toMatch(/Add (<!-- -->)?statutory approval/);
  });

  it("offers Add and an editable status to a role with create and edit", async () => {
    const html = await renderPage(["view", "create", "edit"]);
    expect(html).toMatch(/Add (<!-- -->)?statutory approval/);
    expect(html).not.toContain(` disabled=""`);
  });

  it("locks the status for a view-only role", async () => {
    const html = await renderPage(["view"]);
    expect(html).toContain(` disabled=""`);
  });

  it("labels the button Upload for an approval without documents, the documents label otherwise", async () => {
    const html = await renderPage(["view", "create"], [approval, empty]);
    expect(html.match(/> Upload</g)).toHaveLength(1);
    expect(html.match(/> (<!-- -->)?Statutory documents</g)).toHaveLength(1);
    expect(html).toMatch(/1(<!-- -->)? verified/);
    expect(html).toMatch(/2(<!-- -->)? waiting/);
  });

  it("keeps the documents button for a view-only role, who cannot upload", async () => {
    const html = await renderPage(["view"], [empty]);
    expect(html).not.toMatch(/> Upload</);
    expect(html).toMatch(/> (<!-- -->)?Statutory documents</);
  });
});

describe("statutory KPIs", () => {
  it("counts total, approved, waiting, overdue and rejected", () => {
    const row = (status: StatutoryApproval["status"], dueDate: string | null): StatutoryApproval => ({ ...approval, status, dueDate });
    const kpis = statutoryKpis([
      row("approved", "2000-01-01"), // approved late: not overdue
      row("submitted", "2000-01-01"), // waiting and overdue
      row("in_review", "2999-01-01"), // waiting
      row("not_submitted", null), // no due date: never overdue
      row("rejected", "2999-01-01"), // rejected, not overdue
    ]);
    expect(kpis).toEqual({ total: 5, approved: 1, waiting: 2, overdue: 1, rejected: 1 });
  });

  it("shows the tiles on the page", async () => {
    const html = await renderPage(["view"]);
    for (const label of ["Total statutory approvals", "Approved", "Waiting for approval", "Overdue", "Rejected"]) expect(html).toContain(label);
  });
});

describe("opened from a notification", () => {
  // The drawer itself needs a browser (it renders into document.body), so this checks what opens it.
  it("reads which approval or document to open from the address", () => {
    expect(validateStatutorySearch({ open: "a1", document: 5 })).toEqual({ open: "a1", document: undefined });
    expect(validateStatutorySearch({ document: "d1" })).toEqual({ open: undefined, document: "d1" });
  });

  it("links statutory notifications to the register", () => {
    expect(recordTarget(PROJECT, "statutory_approval", "a1")).toEqual({ to: "/projects/$projectId/statutory", params: { projectId: PROJECT }, search: { open: "a1" } });
    expect(recordTarget(PROJECT, "statutory_document", "d1")).toEqual({ to: "/projects/$projectId/statutory", params: { projectId: PROJECT }, search: { document: "d1" } });
  });
});

describe("due date colour", () => {
  it("is green for an approved approval, red when overdue, plain otherwise", async () => {
    const html = await renderPage(["view"], [
      { ...approval, id: "x1", status: "approved", dueDate: "2000-01-01" },
      { ...approval, id: "x2", status: "submitted", dueDate: "2000-01-01" },
      { ...approval, id: "x3", status: "submitted", dueDate: "2999-01-01" },
    ]);
    const cells = [...html.matchAll(/<td class="whitespace-nowrap px-4 py-3( [^"]*)?">\d+ \w+ \d{4}</g)].map((m) => m[1] ?? "");
    expect(cells).toEqual([" font-medium text-ok", " font-medium text-bad", ""]);
  });
});

describe("approval documents", () => {
  it("offers no upload or Verify to a view-only role", async () => {
    const html = await renderDocs(["view"]);
    expect(html).toContain("own.pdf");
    expect(html).not.toContain(">Upload<");
    expect(html).not.toContain(">Verify<");
  });

  it("offers Verify and Reject on another person's upload only, never on your own", async () => {
    const html = await renderDocs(["view", "approve", "reject"]);
    expect(html.match(/>Verify</g)).toHaveLength(1);
    expect(html.match(/>Reject</g)).toHaveLength(1);
  });

  it("offers Approve once a document is verified and Reject once one is rejected, side by side", async () => {
    const verified = { ...doc("v", "i2"), status: "verified" as const };
    const rejected = { ...doc("r", "i2"), status: "rejected" as const };
    expect(await renderDocs(["view", "edit"])).not.toMatch(/Approve<|> Reject</);
    const one = await renderDocs(["view", "edit"], [verified]);
    expect(one).toMatch(/Approve</);
    expect(one).not.toMatch(/> Reject</);
    const both = await renderDocs(["view", "edit"], [verified, rejected], "in_review");
    expect(both).toMatch(/Approve</);
    expect(both).toMatch(/> Reject</);
  });

  it("hides Approve on an approved approval and both without edit", async () => {
    const verified = { ...doc("v", "i2"), status: "verified" as const };
    expect(await renderDocs(["view", "edit"], [verified], "approved")).not.toMatch(/Approve</);
    expect(await renderDocs(["view", "approve", "reject"], [verified])).not.toMatch(/Approve</);
  });

  it("shows what replaced a rejected document, without offering another replacement or the approval's Reject", async () => {
    const rejected = { ...doc("old", "i2"), status: "rejected" as const };
    const replaced = { ...rejected, replacedBy: { id: "new", fileName: "new.pdf" } };
    const open = await renderDocs(["view", "create", "edit"], [rejected], "in_review");
    expect(open).toContain("Upload replacement");
    expect(open).toMatch(/> Reject</);
    const settled = await renderDocs(["view", "create", "edit"], [replaced, { ...doc("new", "i2"), replacesId: "old" }], "in_review");
    expect(settled).toMatch(/Replaced by (<!-- -->)?new\.pdf/);
    expect(settled).not.toContain("Upload replacement");
    expect(settled).not.toMatch(/> Reject</);
  });
});

describe("labels", () => {
  it("names the register column and the waiting documents with the label helper", async () => {
    const html = await renderPage(["view"]);
    expect(html).not.toContain("Approval / NOC");
    expect(html).toContain("2 statutory documents waiting for verification");
  });
});

describe("edit form", () => {
  const form = { name: "Fire NOC", authority: "Fire department", status: "submitted", dueDate: "2030-01-01", referenceNo: null, approvedOn: null, validUntil: null, note: null };

  it("sends only what was changed, so a status that moved meanwhile is not put back", () => {
    expect(changedFields(approval, { ...form, note: "Inspection booked" })).toEqual({ note: "Inspection booked" });
    expect(changedFields(approval, { ...form, status: "approved", approvedOn: "2026-12-20" })).toEqual({ status: "approved", approvedOn: "2026-12-20" });
  });

  it("sends nothing when nothing was changed", () => {
    expect(changedFields(approval, form)).toEqual({});
  });
});
