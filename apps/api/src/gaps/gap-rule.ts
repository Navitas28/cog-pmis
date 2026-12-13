/**
 * The seam between GapsService and one gap rule (ADR 0026). The rule's severity, areas, blocked actions, visibility,
 * message and fix link are its entry in GAP_RULES (@pmis/shared); the rule here only counts the records the gap covers.
 *
 * A rule is a Nest provider marked with @RegisterGapRule(); GapsService finds every marked provider at start, so no file
 * lists them. Every rule key of the catalogue must have exactly one rule.
 */
import { DiscoveryService } from "@nestjs/core";
import type { GapRuleKey, GapScope } from "@pmis/shared";

/** Which project to count in, and the records a guarded action touches (empty for a whole-project check). */
export interface GapRuleScope extends GapScope {
  tenantId: string;
  projectId: string;
}

export interface GapRule {
  readonly key: GapRuleKey;
  /**
   * How many records the gap covers now; 0 when there is no gap. Must filter by tenant and project, and stay a cheap
   * count: every rule runs on every page load. Rules about records an action touches narrow by the scope's ids
   * (GapScope); project-wide rules ignore them.
   */
  count(scope: GapRuleScope): Promise<number>;
  /**
   * The same count for many projects of one tenant in one query, keyed by project id (projects with 0 may be left out).
   * Required of blocking rules, so the portfolio can mark projects with blocking gaps at a fixed cost per rule, not
   * per project.
   */
  countByProject?(tenantId: string, projectIds: readonly string[]): Promise<Map<string, number>>;
}

export const RegisterGapRule = DiscoveryService.createDecorator<void>();
