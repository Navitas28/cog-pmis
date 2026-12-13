import { ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { DiscoveryService } from "@nestjs/core";
import {
  can,
  DATA_GAPS_CONFLICT,
  type DataGap,
  type DataGapConflict,
  GAP_RULE_KEYS,
  GAP_RULES,
  type GapAction,
  type GapArea,
  type GapRuleDef,
  type GapRuleKey,
  type GapScope,
  gapConflictMessage,
  gapMessage,
  sees,
  withLabels,
} from "@pmis/shared";
import { type Db, InjectDb } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { type GapRule, RegisterGapRule } from "./gap-rule";

/**
 * Data gaps of a project (ADR 0026): what is missing, computed from live data by the gap rules, never stored.
 * One service for the endpoint, the server guards and the home widget.
 *
 * - check: the open gaps a person may see, blocking first, optionally for one area.
 * - require: refuses a guarded action with a 409 (body DataGapConflict) while a gap that blocks it is open. It applies
 *   to everyone, also to roles that do not see the gap; the scope narrows it to the records the action touches.
 */
@Injectable()
export class GapsService implements OnModuleInit {
  private readonly rules = new Map<GapRuleKey, GapRule>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly discovery: DiscoveryService,
    private readonly access: ProjectAccessService,
  ) {}

  onModuleInit() {
    for (const w of this.discovery.getProviders({ metadataKey: RegisterGapRule.KEY })) {
      const rule = w.instance as GapRule;
      if (!GAP_RULE_KEYS.includes(rule.key)) throw new Error(`Gap rule ${w.name} names unknown rule key ${rule.key}`);
      if (this.rules.has(rule.key)) throw new Error(`Two gap rules for ${rule.key}`);
      this.rules.set(rule.key, rule);
    }
    const missing = GAP_RULE_KEYS.filter((k) => !this.rules.has(k));
    if (missing.length) throw new Error(`No gap rule for ${missing.join(", ")}`);
    const unbatched = GAP_RULE_KEYS.filter((k) => GAP_RULES[k].severity === "blocking" && !this.rules.get(k)!.countByProject);
    if (unbatched.length) throw new Error(`Blocking gap rule ${unbatched.join(", ")} has no countByProject`);
  }

  /** The project's open gaps the caller may see (module view, and the sensitivity tag of money rules), blocking first. */
  async check(ctx: RequestContext, projectId: string, area?: GapArea): Promise<DataGap[]> {
    await this.access.get(ctx, projectId);
    return this.open(ctx.tenantId, projectId, this.visible(ctx, area), {});
  }

  /** The rules whose gaps the caller may see (module view, and the sensitivity tag of money rules), optionally of one area. */
  visible(ctx: RequestContext, area?: GapArea): GapRuleDef[] {
    return GAP_RULE_KEYS.map((k) => GAP_RULES[k]).filter(
      (d) => (!area || d.areas.includes(area)) && can(ctx.access, d.module, "view") && (!d.needs || sees(ctx.access, d.needs)),
    );
  }

  /**
   * Per project, how many blocking gaps the caller may see are open; projects with none are left out. For the portfolio:
   * one query per blocking rule, whatever the number of projects. The caller must already have checked access to the
   * projects (ProjectsService.list does).
   */
  async blockingCounts(ctx: RequestContext, projectIds: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!projectIds.length) return out;
    const defs = this.visible(ctx).filter((d) => d.severity === "blocking");
    const counts = await Promise.all(defs.map((d) => this.rules.get(d.key)!.countByProject!(ctx.tenantId, projectIds)));
    for (const byProject of counts) for (const [id, n] of byProject) if (n > 0) out.set(id, (out.get(id) ?? 0) + 1);
    return out;
  }

  /**
   * Throws a 409 carrying the blocking gaps while any gap that blocks the action is open. With a scope, rules about
   * records count only the records the action touches; without one, the whole project.
   */
  async require(ctx: RequestContext, projectId: string, action: GapAction, scope: GapScope = {}): Promise<void> {
    await this.access.get(ctx, projectId);
    const defs = GAP_RULE_KEYS.map((k) => GAP_RULES[k]).filter((d) => d.blocks.includes(action));
    const gaps = await this.open(ctx.tenantId, projectId, defs, scope);
    if (!gaps.length) return;
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const body: DataGapConflict = { code: DATA_GAPS_CONFLICT, message: gapConflictMessage(action, gaps, label), action, gaps };
    throw new ConflictException(body);
  }

  private async open(tenantId: string, projectId: string, defs: GapRuleDef[], scope: GapScope): Promise<DataGap[]> {
    if (!defs.length) return [];
    const counts = await Promise.all(defs.map((d) => this.rules.get(d.key)!.count({ ...scope, tenantId, projectId })));
    const found = defs.map((d, i) => ({ def: d, count: counts[i]! })).filter((g) => g.count > 0);
    if (!found.length) return [];
    const { label } = await projectLabels(this.db, tenantId, projectId);
    const rank = (d: GapRuleDef) => (d.severity === "blocking" ? 0 : 1);
    return found
      .sort((a, b) => rank(a.def) - rank(b.def))
      .map(({ def, count }) => ({
        rule: def.key,
        severity: def.severity,
        areas: [...def.areas],
        blocks: [...def.blocks],
        count,
        message: gapMessage(def.key, count, label),
        fix: { path: def.fix.path, search: { ...def.fix.search }, label: withLabels(def.fix.label, label) },
      }));
  }
}
