import { decimal } from "@pmis/shared";
import { and, eq } from "drizzle-orm";
import { childPath, newId } from "../../common/tree";
import * as s from "../schema";
import { addDays, todayUtc, type Tx } from "./helpers";

/**
 * Variations on the building project (backlog C2, ADR 0012), written as the API would leave them:
 * - V-001, approved 40 days ago: hard rock excavation +350 m3 (more rock than surveyed) and a new non-tendered item,
 *   terrace waterproofing, 1,800 m2 at 640.
 * - V-002, submitted by the quantity surveyor and waiting for the project manager: internal plaster +2,400 m2 for the
 *   lift lobbies. 600 m2 of it is already assigned to Tower 1 ahead of approval, so the item position flags it.
 */
export async function seedVariations(tx: Tx, ctx: { tenantId: string; projectCode: string; qs: string; pm: string }) {
  const { tenantId } = ctx;
  const [project] = await tx.select({ id: s.projects.id }).from(s.projects).where(and(eq(s.projects.tenantId, tenantId), eq(s.projects.code, ctx.projectCode)));
  const projectId = project!.id;
  const [contract] = await tx.select({ id: s.contracts.id }).from(s.contracts).where(and(eq(s.contracts.tenantId, tenantId), eq(s.contracts.projectId, projectId), eq(s.contracts.direction, "upstream")));
  const contractId = contract!.id;
  const items = await tx.select().from(s.boqItems).where(and(eq(s.boqItems.tenantId, tenantId), eq(s.boqItems.projectId, projectId)));
  const item = (code: string) => items.find((i) => i.code === code)!;
  const nodes = await tx.select({ id: s.locationNodes.id, code: s.locationNodes.code }).from(s.locationNodes).where(and(eq(s.locationNodes.tenantId, tenantId), eq(s.locationNodes.projectId, projectId)));
  const node = (code: string) => nodes.find((n) => n.code === code)!.id;
  const today = todayUtc();
  const at = (days: number) => addDays(today, days);

  // ---------- V-001, approved ----------
  const rock = item("1.1.2");
  const finishes = item("5");
  const v1 = newId();
  await tx.insert(s.variations).values({
    id: v1,
    tenantId,
    projectId,
    contractId,
    number: 1,
    title: "Extra hard rock and terrace waterproofing",
    reason: "site_condition",
    customerReference: "SDPL/WFR/SI-014",
    description: "Rock found over a larger area than the soil survey showed; customer asked for an APP membrane on both terraces.",
    status: "approved",
    createdBy: ctx.qs,
    createdAt: at(-46),
    submittedAt: at(-45),
    decidedAt: at(-40),
  });
  const waterproofing = newId();
  await tx.insert(s.boqItems).values({
    id: waterproofing,
    tenantId,
    projectId,
    contractId,
    parentId: finishes.id,
    path: childPath(finishes.path, waterproofing),
    depth: finishes.depth + 1,
    sort: Math.max(...items.map((i) => i.sort)) + 1,
    code: "5.3",
    name: "Terrace waterproofing, APP membrane 4 mm",
    unit: "m2",
    category: "finishes",
    quantity: "1800",
    rate: "640.00",
    budgetQuantity: "1800",
    budgetRate: "540.00",
    status: "confirmed",
    nonTendered: true,
  });
  await tx.update(s.boqItems).set({ quantity: "2750" }).where(and(eq(s.boqItems.tenantId, tenantId), eq(s.boqItems.id, rock.id)));
  await tx.insert(s.variationLines).values([
    { tenantId, variationId: v1, sort: 0, kind: "quantity", boqItemId: rock.id, proposedQuantity: "350", approvedQuantity: "350", beforeQuantity: "2400", beforeRate: "1150.00", status: "approved" },
    {
      tenantId,
      variationId: v1,
      sort: 1,
      kind: "new_item",
      boqItemId: waterproofing,
      parentItemId: finishes.id,
      code: "5.3",
      name: "Terrace waterproofing, APP membrane 4 mm",
      unit: "m2",
      proposedQuantity: "1800",
      proposedRate: "640.00",
      approvedQuantity: "1800",
      approvedRate: "640.00",
      status: "approved",
    },
  ]);
  await tx.insert(s.allocations).values([
    { tenantId, projectId, boqItemId: rock.id, locationNodeId: node("S1"), quantity: "350" },
    { tenantId, projectId, boqItemId: waterproofing, locationNodeId: node("B1-T1"), quantity: "900" },
    { tenantId, projectId, boqItemId: waterproofing, locationNodeId: node("B1-T2"), quantity: "900" },
  ]);
  const r1 = newId();
  await tx.insert(s.approvalRequests).values({
    id: r1,
    tenantId,
    projectId,
    recordType: "variation",
    recordId: v1,
    title: "Variation V-001: Extra hard rock and terrace waterproofing",
    amount: String(350 * 1150 + 1800 * 640),
    status: "approved",
    note: "Rock levels and the customer's instruction letter attached.",
    submittedBy: ctx.qs,
    submittedAt: at(-45),
    decidedAt: at(-40),
  });
  await tx.insert(s.approvalSteps).values({
    tenantId,
    requestId: r1,
    position: 1,
    name: "Project manager",
    approverRole: "project_manager",
    status: "approved",
    decidedBy: ctx.pm,
    decidedAt: at(-40),
    comment: "Agreed with the customer's engineer on site.",
  });

  // ---------- V-002, waiting for approval, with work assigned ahead of it ----------
  const plaster = item("5.1");
  const v2 = newId();
  await tx.insert(s.variations).values({
    id: v2,
    tenantId,
    projectId,
    contractId,
    number: 2,
    title: "Plaster to lift lobbies",
    reason: "design_change",
    customerReference: "Drawing A-112 rev C",
    status: "submitted",
    createdBy: ctx.qs,
    createdAt: at(-4),
    submittedAt: at(-3),
  });
  await tx.insert(s.variationLines).values({
    tenantId,
    variationId: v2,
    sort: 0,
    kind: "quantity",
    boqItemId: plaster.id,
    proposedQuantity: "2400",
    beforeQuantity: plaster.quantity,
    beforeRate: plaster.rate,
    status: "proposed",
  });
  await tx.insert(s.allocations).values({ tenantId, projectId, boqItemId: plaster.id, locationNodeId: node("B1-T1"), quantity: "600" });
  const r2 = newId();
  const title = "Variation V-002: Plaster to lift lobbies";
  await tx.insert(s.approvalRequests).values({
    id: r2,
    tenantId,
    projectId,
    recordType: "variation",
    recordId: v2,
    title,
    amount: String(2400 * Number(plaster.rate)),
    status: "pending",
    note: "Lobby walls were added in revision C of the architectural drawings.",
    submittedBy: ctx.qs,
    submittedAt: at(-3),
  });
  await tx.insert(s.approvalSteps).values({ tenantId, requestId: r2, position: 1, name: "Project manager", approverRole: "project_manager", status: "pending" });
  await tx.insert(s.tasks).values({ tenantId, projectId, title: `Approve: ${title}`, assigneeId: ctx.pm, entityType: "approval_request", entityId: r2, createdBy: ctx.qs, createdAt: at(-3) });
}

/**
 * The road project's variation waiting for the director (domain model 19, director home): the company's variation
 * workflow adds a director step from 1 crore, and V-001, extra granular sub-base for widened shoulders at about
 * 1.2 crore, passed the project manager two days ago and now waits for the director.
 */
export async function seedDirectorApproval(tx: Tx, ctx: { tenantId: string; projectCode: string; qs: string; pm: string; director: string }) {
  const { tenantId } = ctx;
  const [project] = await tx.select({ id: s.projects.id }).from(s.projects).where(and(eq(s.projects.tenantId, tenantId), eq(s.projects.code, ctx.projectCode)));
  const projectId = project!.id;
  const [contract] = await tx.select({ id: s.contracts.id }).from(s.contracts).where(and(eq(s.contracts.tenantId, tenantId), eq(s.contracts.projectId, projectId), eq(s.contracts.direction, "upstream")));
  const [gsb] = await tx.select().from(s.boqItems).where(and(eq(s.boqItems.tenantId, tenantId), eq(s.boqItems.projectId, projectId), eq(s.boqItems.code, "2.1")));
  const today = todayUtc();
  const at = (days: number) => addDays(today, days);
  const director = { name: "Director", approver: { kind: "role" as const, role: "admin" }, minAmount: "10000000" };
  await tx.insert(s.approvalWorkflows).values({
    tenantId,
    recordType: "variation",
    steps: [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null }, director],
    updatedBy: ctx.director,
  });

  const v = newId();
  const quantity = "7200";
  await tx.insert(s.variations).values({
    id: v,
    tenantId,
    projectId,
    contractId: contract!.id,
    number: 1,
    title: "Granular sub-base for widened shoulders",
    reason: "customer_instruction",
    customerReference: "KRDCL/SH17/SI-007",
    description: "The customer widened the paved shoulders by 0.5 m on both sides between km 4 and km 16.",
    status: "submitted",
    createdBy: ctx.qs,
    createdAt: at(-6),
    submittedAt: at(-5),
  });
  await tx.insert(s.variationLines).values({ tenantId, variationId: v, sort: 0, kind: "quantity", boqItemId: gsb!.id, proposedQuantity: quantity, beforeQuantity: gsb!.quantity, beforeRate: gsb!.rate, status: "proposed" });
  const requestId = newId();
  const title = "Variation V-001: Granular sub-base for widened shoulders";
  await tx.insert(s.approvalRequests).values({
    id: requestId,
    tenantId,
    projectId,
    recordType: "variation",
    recordId: v,
    title,
    amount: decimal.mul(quantity, gsb!.rate!),
    status: "pending",
    note: "Customer's site instruction and the revised cross sections attached.",
    submittedBy: ctx.qs,
    submittedAt: at(-5),
  });
  await tx.insert(s.approvalSteps).values([
    { tenantId, requestId, position: 1, name: "Project manager", approverRole: "project_manager", status: "approved", decidedBy: ctx.pm, decidedAt: at(-2), comment: "Quantities checked against the cross sections." },
    { tenantId, requestId, position: 2, name: director.name, approverRole: "admin", minAmount: director.minAmount, status: "pending" },
  ]);
  await tx.insert(s.tasks).values({ tenantId, projectId, title: `Approve: ${title} - step 2 of 2, Director`, assigneeId: ctx.director, entityType: "approval_request", entityId: requestId, createdBy: ctx.qs, createdAt: at(-2) });
}
