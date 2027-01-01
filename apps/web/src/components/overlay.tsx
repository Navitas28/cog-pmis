import { CheckCircle2, X, XCircle } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { gapConflicts } from "@/lib/gap-conflicts";

/** The open dialogs and drawers, oldest first: Escape closes only the last, which is the one on top. */
const escapeStack: object[] = [];

function useEscape(onClose: () => void, open: boolean) {
  // Callers pass a new function on every render, which must not move their dialog to the top of the stack.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const me = {};
    escapeStack.push(me);
    const h = (e: KeyboardEvent) => e.key === "Escape" && escapeStack.at(-1) === me && close.current();
    window.addEventListener("keydown", h);
    return () => {
      window.removeEventListener("keydown", h);
      escapeStack.splice(escapeStack.indexOf(me), 1);
    };
  }, [open]);
}

export function Modal({ open, onClose, title, subtitle, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; size?: "md" | "lg" | "xl" }) {
  useEscape(onClose, open);
  const titleId = useId();
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn("flex max-h-[90vh] w-full flex-col rounded-2xl bg-white shadow-2xl", size === "md" && "max-w-lg", size === "lg" && "max-w-3xl", size === "xl" && "max-w-6xl")}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-7 py-5">
          <div>
            <h2 id={titleId} className="text-xl font-semibold">
              {title}
            </h2>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-slate-100 hover:text-ink" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-7 py-6">{children}</div>
        {footer && <div className="flex items-center justify-end gap-3 border-t border-line px-7 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  useEscape(onClose, open);
  const titleId = useId();
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-labelledby={titleId} className="flex h-full w-full max-w-[35rem] flex-col bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-line px-7 py-5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold">
              {title}
            </h2>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-slate-100 hover:text-ink" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-7 py-6">{children}</div>
        {footer && <div className="flex items-center justify-end gap-3 border-t border-line px-7 py-4">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

type Toast = { id: number; kind: "ok" | "error"; text: string; at: number };
const ToastCtx = createContext<(kind: Toast["kind"], text: string) => void>(() => {});
const ToastControl = createContext<{ onNavigate: () => void; setClearance: (key: string, px: number) => void }>({ onNavigate: () => {}, setClearance: () => {} });

/** How long a success message stays; an error stays until closed or the screen changes. */
const OK_MS = 4000;
/** A message shown with a change of screen (saved, then moved on) belongs to the new screen. */
const WITH_NAVIGATION_MS = 1000;

/**
 * Messages at the bottom center. Success messages go after a few seconds; errors stay until closed or until the person
 * moves to another screen. A bar fixed to the bottom of the screen (a save bar) lifts them clear (`useToastClearance`).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [clearances, setClearances] = useState<Record<string, number>>({});
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (kind: Toast["kind"], text: string) => {
      // A change refused for data gaps already shows its gaps with fix links (GapConflictDialog); skip its plain message.
      if (kind === "error" && gapConflicts.covers(text)) return;
      const id = Date.now() + Math.random();
      setToasts((t) => [...t, { id, kind, text, at: Date.now() }]);
      if (kind === "ok") setTimeout(() => dismiss(id), OK_MS);
    },
    [dismiss],
  );
  const control = useMemo(
    () => ({
      onNavigate: () => setToasts((t) => (t.length ? t.filter((x) => Date.now() - x.at < WITH_NAVIGATION_MS) : t)),
      setClearance: (key: string, px: number) =>
        setClearances((c) => {
          if ((c[key] ?? 0) === px) return c;
          const { [key]: _, ...rest } = c;
          return px ? { ...rest, [key]: px } : rest;
        }),
    }),
    [],
  );
  const lift = Math.max(0, ...Object.values(clearances));
  return (
    <ToastCtx.Provider value={push}>
      <ToastControl.Provider value={control}>
        {children}
        {createPortal(
          // Bottom center, away from the right-aligned footers of drawers and dialogs, and never in the way of a click:
          // a click on a message goes to what is under it; only its dismiss button takes clicks.
          <div className="pointer-events-none fixed left-1/2 z-[60] flex w-max max-w-[calc(100vw-3rem)] -translate-x-1/2 flex-col items-center gap-2 transition-[bottom]" style={{ bottom: 24 + lift }}>
            {toasts.map((t) => (
              <div key={t.id} role="status" className="flex max-w-md items-start gap-3 rounded-xl border border-line bg-white py-3 pl-4 pr-2 text-sm shadow-lg">
                {t.kind === "ok" ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-bad" />}
                <span className="min-w-0 flex-1 pt-px">{t.text}</span>
                <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="pointer-events-auto grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-slate-100 hover:text-ink">
                  <X className="size-4" />
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
      </ToastControl.Provider>
    </ToastCtx.Provider>
  );
}

/** Clears the messages of the screen left behind; mounted once inside the router. */
export function useToastsFollowNavigation(pathname: string) {
  const { onNavigate } = useContext(ToastControl);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onNavigate();
  }, [pathname, onNavigate]);
}

/** Keeps messages clear of a bar fixed to the bottom of the screen while it is shown; returns the ref callback for the bar. */
export function useToastClearance<T extends HTMLElement>() {
  const { setClearance } = useContext(ToastControl);
  const key = useId();
  const [el, ref] = useState<T | null>(null);
  useEffect(() => {
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      // Only while the bar sits at the bottom of the screen (a sticky bar scrolled to its place).
      const atBottom = r.height > 0 && r.bottom >= window.innerHeight - 2 && r.top < window.innerHeight;
      setClearance(key, atBottom ? Math.ceil(window.innerHeight - r.top) : 0);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, { capture: true });
      setClearance(key, 0);
    };
  }, [el, key, setClearance]);
  return ref;
}

export const useToast = () => useContext(ToastCtx);

/** A button for an action that cannot be taken back: it asks first, and acts only on the second click. */
export function ConfirmButton({ children, trigger, onConfirm, loading, size, warning = "This cannot be undone.", confirmLabel = "Yes, cancel it" }: { children?: ReactNode; /** A control of another shape, which asks by calling `ask`. */ trigger?: (ask: () => void) => ReactNode; onConfirm: () => void; loading?: boolean; size?: "sm"; warning?: ReactNode; confirmLabel?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {trigger ? (
        trigger(() => setOpen(true))
      ) : (
        <Button size={size} variant="ghost" loading={loading} onClick={() => setOpen(true)}>
          {children}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Are you sure?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              No, keep it
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </>
        }
      >
        <p className="text-[0.9375rem]">{warning}</p>
      </Modal>
    </>
  );
}
