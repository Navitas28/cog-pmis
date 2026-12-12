import { Link } from "@tanstack/react-router";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";

/** One entry of a menu: an action, or a link to a screen. `divided` draws a line above it. */
export type MenuItem = {
  label: string;
  icon: LucideIcon;
  divided?: boolean;
} & ({ onSelect: () => void } | { to: string; params?: Record<string, string> });

/**
 * A button that opens a short list of related actions, for page headers that would otherwise run out of room
 * (the BOQ page's Excel imports, export and import log). Follows the WAI-ARIA menu button pattern: Enter, space or
 * arrow down open it on the first item, arrows move, Escape closes and returns focus to the button.
 */
export function MenuButton({
  label,
  icon: Icon,
  items,
  align = "end",
  busy,
}: {
  label: ReactNode;
  icon?: LucideIcon;
  items: MenuItem[];
  align?: "start" | "end";
  /** Shows a spinner on the button while an action started from the menu runs. */
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const entries = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const focusAt = (i: number) => {
    const all = entries();
    all[(i + all.length) % all.length]?.focus();
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
    }
  };
  const onMenuKey = (e: KeyboardEvent) => {
    const at = entries().indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") focusAt(at + 1);
    else if (e.key === "ArrowUp") focusAt(at - 1);
    else if (e.key === "Home") focusAt(0);
    else if (e.key === "End") focusAt(-1);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") close(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  const itemClass = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[0.9375rem] text-ink outline-none hover:bg-brand-50 focus-visible:bg-brand-50";
  return (
    <div ref={root} className="relative">
      <Button ref={button} loading={busy} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)} onKeyDown={onButtonKey}>
        {Icon && !busy && <Icon className="size-4" />}
        {label}
        <ChevronDown className={cn("size-4 text-muted transition-transform duration-150", open && "rotate-180")} />
      </Button>
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          onKeyDown={onMenuKey}
          className={cn("absolute top-full z-30 mt-1.5 min-w-56 rounded-xl border border-line bg-white p-1.5 shadow-lg shadow-slate-900/5", align === "end" ? "right-0" : "left-0")}
        >
          {items.map((item) => {
            const content = (
              <>
                <item.icon className="size-4 shrink-0 text-brand-600" />
                <span className="whitespace-nowrap">{item.label}</span>
              </>
            );
            return (
              <div key={item.label} role="none" className={cn(item.divided && "mt-1.5 border-t border-line pt-1.5")}>
                {"to" in item ? (
                  <Link to={item.to} params={item.params as never} role="menuitem" tabIndex={-1} className={itemClass} onClick={() => close(false)}>
                    {content}
                  </Link>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className={itemClass}
                    onClick={() => {
                      close();
                      item.onSelect();
                    }}
                  >
                    {content}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
