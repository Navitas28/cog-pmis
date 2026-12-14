/**
 * The fix-link filter of a page (ADR 0026, plan B5): the page a data gap links to shows only the records the gap
 * counts, with a chip that says what is shown and removes the filter.
 */
import { gapMessage, type GapRuleKey } from "@pmis/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ListFilter, X } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { fixLinkRule } from "@/lib/fix-links";
import { useLabels } from "@/lib/labels";

/** The gap rule the page is filtered by (from its search params, validated by the route), and how to drop the filter. */
export function useFixFilter(path: string): { rule: GapRuleKey | null; clear: () => void } {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const rule = fixLinkRule(path, search);
  const clear = useCallback(() => void navigate({ to: ".", search: {} as never, replace: true }), [navigate]);
  return { rule, clear };
}

/**
 * "3 BOQ items have no rate", with a button that shows every row again. Arriving low on the page (below the banner,
 * tiles and charts), it scrolls up into view, so the filtered rows are what the fix link shows first.
 */
export function FixFilterChip({ rule, count, onClear }: { rule: GapRuleKey; count: number; onClear: () => void }) {
  const L = useLabels();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) el.scrollIntoView({ block: "start" });
  }, [rule]);
  return (
    <span
      ref={ref}
      className="inline-flex h-8 scroll-mt-44 items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 pl-3 pr-1 text-[0.8125rem] font-medium text-brand-700"
      role="status"
    >
      <ListFilter className="size-4 shrink-0" aria-hidden />
      <span className="tabular">{gapMessage(rule, count, L)}</span>
      <button
        type="button"
        onClick={onClear}
        className="ml-0.5 grid size-6 place-items-center rounded-full text-brand-600 transition-colors hover:bg-brand-100 hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-brand-500"
        aria-label="Remove filter"
        title="Show all rows"
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}
