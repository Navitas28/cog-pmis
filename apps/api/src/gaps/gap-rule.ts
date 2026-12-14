/**
 * The seam between GapsService and one gap rule (ADR 0026). The rule's severity, areas, blocked actions, visibility,
 * message and fix link are its entry in GAP_RULES (@pmis/shared); the rule here only counts the records the gap covers.
 *
 * A rule is a Nest provider marked with @RegisterGapRule(); GapsService finds every marked provider at start, so no file
 * lists them. Every rule key of the catalogue must have exactly one rule.
 */
import { DiscoveryService } from "@nestjs/core";
import type { GapRuleKey, GapScope, NamedGapRuleKey } from "@pmis/shared";

/** Which project to count in, and the records a guarded action touches (empty for a whole-project check). */
export interface GapRuleScope extends GapScope {
  tenantId: string;
  projectId: string;
}

/** A rule that does not apply to the project yet: neither open nor passed, and left out of the passed checks' total. */
export const NOT_APPLICABLE = "not_applicable";

/**
 * What a rule found: how many records the gap covers (0 when there is no gap), or NOT_APPLICABLE. A named rule
 * (NamedGapRuleKey) answers an open gap with the name of the one record it is about, for the {name} placeholder of its
 * message ("Baseline 1 has no value").
 */
export type GapCount<K extends GapRuleKey> = (K extends NamedGapRuleKey ? { count: number; name: string } | 0 : number) | typeof NOT_APPLICABLE;

export interface GapRule<K extends GapRuleKey> {
  readonly key: K;
  /**
   * What the gap covers now. Must filter by tenant and project, and stay a cheap query: every rule runs on every page
   * load. Rules about records an action touches narrow by the scope's ids (GapScope); project-wide rules ignore them.
   */
  count(scope: GapRuleScope): Promise<GapCount<K>>;
  /**
   * The same count for many projects of one tenant in one query, keyed by project id (projects with 0 may be left out).
   * Required of blocking rules, so the portfolio can mark projects with blocking gaps at a fixed cost per rule, not
   * per project.
   */
  countByProject?(tenantId: string, projectIds: readonly string[]): Promise<Map<string, number>>;
}

/** A rule of any key, as GapsService holds them. */
export type AnyGapRule = { [K in GapRuleKey]: GapRule<K> }[GapRuleKey];

export const RegisterGapRule = DiscoveryService.createDecorator<void>();
