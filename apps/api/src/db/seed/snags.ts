/**
 * Snags on both demo projects (domain model 15.1): open ones, one past its expected date of closure, one waiting to be
 * checked and one closed. None is assigned to a person, so the demo's task lists stay as they are, and none carries
 * photos: add them in the app.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { newId } from "../../common/tree";
import * as s from "../schema";
import { addDays, iso, todayUtc, type Tx } from "./helpers";

interface SeedSnag {
  title: string;
  description: string;
  spot: string;
  /** Days from today. */
  raised: number;
  due: number;
  raisedFor?: "customer";
  /** Name of a seeded vendor or subcontractor. */
  party?: string;
  state?: { status: "resolved" | "closed"; remarks: string };
}

const BUILDING: SeedSnag[] = [
  { title: "Cracked tile in the lobby", description: "Two floor tiles next to the lift are cracked. Replace both.", spot: "Entrance lobby, next to the lift", raised: -9, due: -2, raisedFor: "customer" },
  { title: "Geyser fitted on the wrong wall", description: "The geyser has to be on the front wall, as in the drawing.", spot: "Ground floor bathroom", raised: -5, due: 4 },
  { title: "Door frame not in plumb", description: "The main door scrapes the floor on closing.", spot: "Flat 101, main door", raised: -12, due: -4, state: { status: "resolved", remarks: "Checked with a plumb line: the frame is true, the hinge was loose and has been tightened." } },
  { title: "Paint mark on window glass", description: "Primer splashed on the glass.", spot: "Staircase window", raised: -20, due: -14, state: { status: "closed", remarks: "Glass cleaned; no scratch." } },
];

const ROAD: SeedSnag[] = [
  { title: "Kerb stone broken", description: "One kerb stone broken while the shoulder was compacted.", spot: "LHS, near the culvert", raised: -6, due: 3, party: "Kaveri Earthmovers" },
  { title: "Water ponding on the carriageway", description: "Water stands after rain; the camber looks flat.", spot: "RHS lane", raised: -15, due: -3, raisedFor: "customer" },
];

export async function seedSnags(tx: Tx, ctx: { tenantId: string; raisedBy: string; checker: string }) {
  const { tenantId } = ctx;
  const today = todayUtc();
  const parties = await tx.select({ id: s.parties.id, name: s.parties.name }).from(s.parties).where(eq(s.parties.tenantId, tenantId));
  for (const [code, list] of [
    ["WFR-01", BUILDING],
    ["SH17-W", ROAD],
  ] as const) {
    const [project] = await tx.select({ id: s.projects.id }).from(s.projects).where(and(eq(s.projects.tenantId, tenantId), eq(s.projects.code, code)));
    // The lowest locations of the tree (floors, segments), where defects are found.
    const places = await tx
      .select({ id: s.locationNodes.id })
      .from(s.locationNodes)
      .where(and(eq(s.locationNodes.tenantId, tenantId), eq(s.locationNodes.projectId, project!.id), sql`not exists (select 1 from location_nodes c where c.parent_id = ${s.locationNodes.id})`))
      .orderBy(asc(s.locationNodes.path));
    for (const [i, snag] of list.entries()) {
      const id = newId();
      const raisedAt = addDays(today, snag.raised);
      const resolved = snag.state ? addDays(today, snag.raised + 3) : null;
      const closed = snag.state?.status === "closed" ? addDays(today, snag.raised + 4) : null;
      await tx.insert(s.snags).values({
        id,
        tenantId,
        projectId: project!.id,
        number: i + 1,
        title: snag.title,
        description: snag.description,
        locationNodeId: places[i % places.length]!.id,
        spot: snag.spot,
        raisedFor: snag.raisedFor ?? "own",
        partyId: parties.find((p) => p.name === snag.party)?.id ?? null,
        dueDate: iso(addDays(today, snag.due)),
        status: snag.state?.status ?? "open",
        resolution: snag.state ? "fixed" : null,
        resolutionRemarks: snag.state?.remarks ?? null,
        resolvedBy: snag.state ? ctx.raisedBy : null,
        resolvedAt: resolved,
        closedBy: closed ? ctx.checker : null,
        closedAt: closed,
        createdBy: ctx.raisedBy,
        createdAt: raisedAt,
      });
      const events = [
        { kind: "raised", note: null, actorId: ctx.raisedBy, createdAt: raisedAt },
        ...(resolved ? [{ kind: "resolved", note: snag.state!.remarks, actorId: ctx.raisedBy, createdAt: resolved }] : []),
        ...(closed ? [{ kind: "closed", note: null, actorId: ctx.checker, createdAt: closed }] : []),
      ];
      await tx.insert(s.snagEvents).values(events.map((e) => ({ tenantId, snagId: id, ...e })));
    }
  }
}
