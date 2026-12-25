import { CatchBoundary, useNavigate } from "@tanstack/react-router";
import { Maximize2, MessageSquarePlus, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { useLabels } from "@/lib/labels";
import { ChatPanel } from "./ChatPanel";
import { newChat } from "./chat-store";

const iconButton = "grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-ink";

function Widget({ projectId }: { projectId?: string }) {
  const L = useLabels();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const toPage = (tab?: "table") => void navigate({ to: "/analyst", search: { ...(projectId ? { project: projectId } : {}), ...(tab ? { tab } : {}) } });

  return (
    <>
      {open && (
        <section role="dialog" aria-label={L("assistant")} className="fixed bottom-24 right-6 z-20 flex h-[min(40rem,calc(100dvh-8rem))] w-[min(28rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-xl max-md:right-4">
          <header className="flex items-center gap-1 border-b border-line bg-white px-4 py-2.5">
            <p className="flex-1 font-semibold text-ink">{L("assistant")}</p>
            <Button size="sm" variant="ghost" onClick={newChat}><MessageSquarePlus className="size-4" /> New chat</Button>
            <button type="button" className={iconButton} aria-label="Open as a page" title="Open as a page" onClick={() => toPage()}><Maximize2 className="size-4" /></button>
            <button type="button" className={iconButton} aria-label="Close" title="Close" onClick={close}><X className="size-4" /></button>
          </header>
          <div className="min-h-0 flex-1"><ChatPanel projectId={projectId} onOpenTable={() => toPage("table")} /></div>
        </section>
      )}
      <button ref={opener} type="button" aria-expanded={open} aria-label={open ? `Close ${L("assistant")}` : `Ask ${L("assistant")}`} title={L("assistant")} onClick={() => setOpen(!open)} className="fixed bottom-6 right-6 z-20 grid size-13 place-items-center rounded-full bg-brand-600 text-white shadow-lg hover:bg-brand-700 max-md:right-4">
        {open ? <X className="size-6" /> : <Sparkles className="size-6" />}
      </button>
    </>
  );
}

/** The floating chat on every screen. A fault in it takes only itself away, never the screen under it. */
export const ChatWidget = ({ projectId }: { projectId?: string }) => (
  <CatchBoundary getResetKey={() => "assistant"} errorComponent={() => null}>
    <Widget projectId={projectId} />
  </CatchBoundary>
);
