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
import { type AnyGapRule, NOT_APPLICABLE, RegisterGapRule } from "./gap-rule";

/**
 * Data gaps of a project (ADR 0026): what is missing, computed from live data by the gap rules, never stored.
 * One service for the endpoint, the server guards and the home widget.
 *
 * - check: the open gaps a person may see, blocking first, optionally for one area.
 * - review: the open gaps and the passed rules, leaving out rules that do not apply to the project yet (the setup widget).
 * - require: refuses a guarded action with a 409 (body DataGapConflict) while a gap that blocks it is open. It applies
 *   to everyone, also to roles that do not see the gap; the scope narrows it to the records the action touches.
 */
@Injectable()
export class GapsService implements OnModuleInit {
  private readonly rules = new Map<GapRuleKey, AnyGapRule>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly discovery: DiscoveryService,
    private readonly access: ProjectAccessService,
  ) {}

  onModuleInit() {
    for (const w of this.discovery.getProviders({ metadataKey: RegisterGapRule.KEY })) {
      const rule = w.instance as AnyGapRule;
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
    return (await this.evaluate(ctx.tenantId, projectId, this.visible(ctx, area), {})).open;
  }

  /**
   * Every rule the caller may see that applies to the project now, split in two: the open gaps (as check gives them)
   * and the rules that passed. Rules that do not apply yet are in neither.
   */
  async review(ctx: RequestContext, projectId: string): Promise<{ open: DataGap[]; passed: GapRuleDef[] }> {
    await this.access.get(ctx, projectId);
    const visible = this.visible(ctx);
    const { open, notApplicable } = await this.evaluate(ctx.tenantId, projectId, visible, {});
    const settled = new Set<GapRuleKey>([...open.map((g) => g.rule), ...notApplicable]);
    return { open, passed: visible.filter((d) => !settled.has(d.key)) };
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
    const gaps = (await this.evaluate(ctx.tenantId, projectId, defs, scope)).open;
    if (!gaps.length) return;
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const body: DataGapConflict = { code: DATA_GAPS_CONFLICT, message: gapConflictMessage(action, gaps, label), action, gaps };
    throw new ConflictException(body);
  }

  /** Runs the rules: the open gaps, blocking first, and the rules that do not apply to the project yet. */
  private async evaluate(tenantId: string, projectId: string, defs: GapRuleDef[], scope: GapScope): Promise<{ open: DataGap[]; notApplicable: GapRuleKey[] }> {
    if (!defs.length) return { open: [], notApplicable: [] };
    const results = await Promise.all(defs.map((d) => this.rules.get(d.key)!.count({ ...scope, tenantId, projectId })));
    const notApplicable = defs.filter((_, i) => results[i] === NOT_APPLICABLE).map((d) => d.key);
    const found = defs
      .map((def, i) => {
        const r = results[i]!;
        return r === NOT_APPLICABLE ? null : typeof r === "number" ? { def, count: r, name: undefined } : { def, count: r.count, name: r.name };
      })
      .filter((g): g is { def: GapRuleDef; count: number; name: string | undefined } => !!g && g.count > 0);
    if (!found.length) return { open: [], notApplicable };
    const { label } = await projectLabels(this.db, tenantId, projectId);
    const rank = (d: GapRuleDef) => (d.severity === "blocking" ? 0 : 1);
    const open = found
      .sort((a, b) => rank(a.def) - rank(b.def))
      .map(({ def, count, name }) => ({
        rule: def.key,
        severity: def.severity,
        areas: [...def.areas],
        blocks: [...def.blocks],
        count,
        message: gapMessage(def.key, count, label, name),
        fix: { path: def.fix.path, search: { ...def.fix.search }, label: withLabels(def.fix.label, label) },
      }));
    return { open, notApplicable };
  }
}
