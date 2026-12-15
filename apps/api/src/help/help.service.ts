import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  ADMIN_ROLE,
  HELP_CHECKLIST_STATUSES,
  type HelpChecklist,
  type HelpChecklistEntry,
  type HelpChecklistInput,
  type HelpChecklistStatus,
  type HelpGuide,
  type HelpGuideSummary,
  type HelpRouteMap,
  type HelpSample,
  type HelpSearchHit,
  type HelpTeamProgress,
} from "@pmis/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { type Db, InjectDb } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { helpChecklistEntries, identities, memberships } from "../db/schema";
import { fullGuide, type GuideLibrary, summary } from "./guides";
import type { SampleFile } from "./samples";
import { searchGuides } from "./search";

export const GUIDE_LIBRARY = Symbol("GUIDE_LIBRARY");
export const HELP_SAMPLE_FILES = Symbol("HELP_SAMPLE_FILES");

type EntryRow = { stepId: string; status: string; note: string | null; updatedAt: Date };

/**
 * The help module for testers (ADR 0028, ADR 0029): guides and sample files read at startup, and each tester's test
 * checklist, stored per company and person. The controller lets only users of test companies in.
 */
@Injectable()
export class HelpService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(GUIDE_LIBRARY) private readonly library: GuideLibrary,
    @Inject(HELP_SAMPLE_FILES) private readonly samples: SampleFile[],
  ) {}

  guides(): HelpGuideSummary[] {
    return this.library.guides.map(summary);
  }

  guide(slug: string): HelpGuide {
    const g = this.library.guides.find((x) => x.slug === slug);
    if (!g) throw new NotFoundException("There is no guide with this name");
    return fullGuide(g);
  }

  search(q: string): HelpSearchHit[] {
    return searchGuides(this.library, q);
  }

  routes(): HelpRouteMap {
    return this.library.routes;
  }

  sampleList(): HelpSample[] {
    return this.samples.map((s) => s.info);
  }

  /** An allow-listed sample by its exact name; anything else is not there. */
  sample(name: string): SampleFile {
    const s = this.samples.find((x) => x.name === name);
    if (!s) throw new NotFoundException("There is no sample file with this name");
    return s;
  }

  /** The caller's checklist: every current step in id order, untouched ones not started. */
  async checklist(ctx: RequestContext): Promise<HelpChecklist> {
    const rows = await this.db
      .select({ stepId: helpChecklistEntries.stepId, status: helpChecklistEntries.status, note: helpChecklistEntries.note, updatedAt: helpChecklistEntries.updatedAt })
      .from(helpChecklistEntries)
      .where(and(eq(helpChecklistEntries.tenantId, ctx.tenantId), eq(helpChecklistEntries.identityId, this.person(ctx))));
    return { entries: this.entries(rows) };
  }

  /** Sets the caller's state of one current step. */
  async setStep(ctx: RequestContext, stepId: string, input: HelpChecklistInput): Promise<HelpChecklistEntry> {
    if (!this.library.stepIds.includes(stepId)) throw new NotFoundException("There is no walkthrough step with this id");
    const note = input.note ? input.note : null;
    const [row] = await this.db
      .insert(helpChecklistEntries)
      .values({ tenantId: ctx.tenantId, identityId: this.person(ctx), stepId, status: input.status, note })
      .onConflictDoUpdate({
        target: [helpChecklistEntries.tenantId, helpChecklistEntries.identityId, helpChecklistEntries.stepId],
        set: { status: input.status, note, updatedAt: sql`now()` },
      })
      .returning({ stepId: helpChecklistEntries.stepId, status: helpChecklistEntries.status, note: helpChecklistEntries.note, updatedAt: helpChecklistEntries.updatedAt });
    return toEntry(row!);
  }

  /** The test lead view: every active person of the company with their checklist. Admins only. */
  async team(ctx: RequestContext): Promise<HelpTeamProgress> {
    if (ctx.role !== ADMIN_ROLE) throw new ForbiddenException("Only admins of the test company see every tester's progress");
    const people = await this.db
      .select({ identityId: identities.id, name: identities.name, role: memberships.role })
      .from(memberships)
      .innerJoin(identities, eq(identities.id, memberships.identityId))
      .where(and(eq(memberships.tenantId, ctx.tenantId), eq(memberships.active, true)))
      .orderBy(asc(identities.name), asc(identities.id));
    const rows = await this.db
      .select({ identityId: helpChecklistEntries.identityId, stepId: helpChecklistEntries.stepId, status: helpChecklistEntries.status, note: helpChecklistEntries.note, updatedAt: helpChecklistEntries.updatedAt })
      .from(helpChecklistEntries)
      .where(eq(helpChecklistEntries.tenantId, ctx.tenantId));
    return {
      stepIds: this.library.stepIds,
      testers: people.map((p) => {
        const entries = this.entries(rows.filter((r) => r.identityId === p.identityId));
        const counts = Object.fromEntries(HELP_CHECKLIST_STATUSES.map((s) => [s, 0])) as Record<HelpChecklistStatus, number>;
        for (const e of entries) counts[e.status]++;
        return { ...p, counts, entries };
      }),
    };
  }

  private person(ctx: RequestContext): string {
    if (!ctx.identityId) throw new ForbiddenException("The checklist belongs to a person");
    return ctx.identityId;
  }

  /** One entry per current step, in id order; rows of retired steps are left out. */
  private entries(rows: EntryRow[]): HelpChecklistEntry[] {
    const byStep = new Map(rows.map((r) => [r.stepId, r]));
    return this.library.stepIds.map((stepId) => {
      const row = byStep.get(stepId);
      return row ? toEntry(row) : { stepId, status: "not_started", note: null, updatedAt: null };
    });
  }
}

const toEntry = (r: EntryRow): HelpChecklistEntry => ({ stepId: r.stepId, status: r.status as HelpChecklistStatus, note: r.note, updatedAt: r.updatedAt.toISOString() });
