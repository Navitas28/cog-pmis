import { Keyboard, X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { FLOATING_SHADOW } from "../scene-utils";
import { usePresence } from "../ui/motion";
import { Key } from "./chrome";

export interface ShortcutRow {
  keys: string[];
  does: string;
}

/**
 * The keyboard shortcuts of the 3D space as a small card that rises beside the "?" button. Esc, a click outside or the
 * close button put it away.
 */
export function ShortcutsSheet({ open, rows, onClose, className }: { open: boolean; rows: ShortcutRow[]; onClose: () => void; className?: string }): ReactNode {
  const { mounted, shown } = usePresence(open, 180);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest("[data-shortcuts-toggle]")) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      // A dialog over the page owns its Esc.
      if (e.key !== "Escape" || document.querySelector("[role='dialog'][aria-modal='true']")) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("pointerdown", away);
    // Before the page's own Esc (step back), so Esc closes the sheet first.
    window.addEventListener("keydown", esc, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc, { capture: true });
    };
  }, [open, onClose]);
  if (!mounted) return null;
  return (
    <div
      ref={ref}
      data-label-obstacle
      role="region"
      aria-label="Keyboard shortcuts"
      className={cn(
        "pointer-events-auto w-[18.5rem] rounded-2xl bg-white/95 p-4 ring-1 ring-black/[0.06] backdrop-blur transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
        FLOATING_SHADOW,
        shown ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
        className,
      )}
    >
      <div className="mb-3 flex items-center gap-2">
        <Keyboard className="size-4 text-brand-600" aria-hidden />
        <h2 className="flex-1 text-[0.8125rem] font-semibold text-ink">Keyboard shortcuts</h2>
        <button type="button" onClick={onClose} aria-label="Close shortcuts" className="grid size-7 place-items-center rounded-full text-muted hover:bg-slate-100 hover:text-ink">
          <X className="size-4" />
        </button>
      </div>
      <dl className="space-y-2 text-[0.8125rem]">
        {rows.map((r) => (
          <div key={r.does} className="flex items-center justify-between gap-3">
            <dt className="text-muted">{r.does}</dt>
            <dd className="flex shrink-0 items-center gap-1">
              {r.keys.map((k) => (
                <Key key={k}>{k}</Key>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
