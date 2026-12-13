import { type DataGap, type GapAction, type GapRuleKey, gapConflictMessage } from "@pmis/shared";

type Label = (key: string, form: "one" | "many") => string;

/** Whether an action is refused by the open gaps of its page, and the sentence that says why (the server's wording). */
export interface GapBlock {
  blocked: boolean;
  reason: string | null;
  gaps: DataGap[];
}

export function gapBlock(gaps: readonly DataGap[], action: GapAction, label: Label): GapBlock {
  const blocking = gaps.filter((g) => g.severity === "blocking" && g.blocks.includes(action));
  if (!blocking.length) return { blocked: false, reason: null, gaps: [] };
  return { blocked: true, reason: gapConflictMessage(action, blocking, label), gaps: blocking };
}

/** Rules whose records are left out of every amount: an item with no rate or no quantity adds nothing to a total. */
const AMOUNT_RULES: readonly GapRuleKey[] = ["boq_item_no_rate", "boq_item_no_quantity"];

/** Whether money totals leave records out while these gaps are open, so they are marked partial (ADR 0026). */
export function moneyIsPartial(gaps: readonly DataGap[]): boolean {
  return amountGaps(gaps).length > 0;
}

/** The open gaps that leave records out of amounts. */
export function amountGaps(gaps: readonly DataGap[]): DataGap[] {
  return gaps.filter((g) => AMOUNT_RULES.includes(g.rule));
}
