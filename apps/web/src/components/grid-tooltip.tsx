import type { ICellRendererParams } from "ag-grid-community";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/** Whether an element's text is cut off at its right edge. */
const cutOff = (el: HTMLElement | null) => !!el && el.scrollWidth > el.clientWidth;

/**
 * Cell text on one line, ending in an ellipsis when it does not fit, with `tooltip` as the grid's tooltip only while
 * the text is cut off, so the tooltip never covers rows to repeat what the cell already shows. `always` shows it
 * whatever the width, for a tooltip that says more than the cell (a description the grid has no column for).
 */
export function TruncatedCellText({ params, tooltip, always = false, className, children }: { params: ICellRendererParams; tooltip: string; always?: boolean; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { setTooltip } = params;
  useEffect(() => {
    setTooltip(tooltip, () => always || cutOff(ref.current));
  }, [setTooltip, tooltip, always]);
  return (
    <span ref={ref} className={cn("block truncate", className)}>
      {children}
    </span>
  );
}
