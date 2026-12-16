import type { MediaSummary } from "@pmis/shared";
import { CalendarClock, ChevronLeft, ChevronRight, Download, MapPin, User, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { mediaUrl } from "@/lib/uploads";

export interface ViewerPhoto extends MediaSummary {
  /** What the photo is evidence of, shown under the file name. */
  caption?: string | null;
}

/**
 * Full-screen photo viewer: preview image, previous and next with arrow keys, when and where it was taken,
 * and a download of the original.
 */
/** `urlOf` serves photos that have their own endpoints, such as a snag's; else they are the project's. */
export function PhotoViewer({
  projectId,
  photos,
  index,
  onClose,
  urlOf,
}: {
  projectId: string;
  photos: ViewerPhoto[];
  index: number;
  onClose: () => void;
  urlOf?: (mediaId: string, variant: "thumb" | "preview" | "original") => string;
}) {
  const url = useCallback(
    (mediaId: string, variant: "thumb" | "preview" | "original") => (urlOf ? urlOf(mediaId, variant) : mediaUrl(projectId, mediaId, variant)),
    [projectId, urlOf],
  );
  const [i, setI] = useState(index);
  const [loaded, setLoaded] = useState<string | null>(null);
  const p = photos[i]!;
  const go = useCallback((d: number) => setI((n) => (n + d + photos.length) % photos.length), [photos.length]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [go, onClose]);

  // Warm the neighbours so stepping through is instant.
  useEffect(() => {
    for (const d of [1, -1]) {
      const n = photos[(i + d + photos.length) % photos.length];
      if (n && n.id !== p.id) new Image().src = url(n.id, "preview");
    }
  }, [i, p.id, photos, url]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
      className="fixed inset-0 z-[70] flex flex-col bg-slate-950/95 text-white"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex items-center justify-between gap-4 px-5 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{p.fileName}</p>
          {p.caption && <p className="truncate text-[0.8125rem] text-slate-300">{p.caption}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {photos.length > 1 && (
            <span className="mr-2 text-[0.8125rem] tabular-nums text-slate-300">
              {i + 1} / {photos.length}
            </span>
          )}
          <a href={url(p.id, "original")} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8125rem] hover:bg-white/10" aria-label="Download original">
            <Download className="size-4" /> Original
          </a>
          <button onClick={onClose} className="rounded-full p-2 hover:bg-white/10" aria-label="Close viewer">
            <X className="size-5" />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {loaded !== p.id && <img src={url(p.id, "thumb")} alt="" aria-hidden className="absolute max-h-full max-w-[calc(100%-8rem)] scale-100 object-contain blur-sm" />}
        <img
          key={p.id}
          src={url(p.id, "preview")}
          alt={p.fileName}
          onLoad={() => setLoaded(p.id)}
          className={cn("relative max-h-full max-w-full rounded-lg object-contain shadow-2xl transition-opacity duration-200", loaded === p.id ? "opacity-100" : "opacity-0")}
        />
        {photos.length > 1 && (
          <>
            <button onClick={() => go(-1)} className="absolute left-4 rounded-full bg-white/10 p-2.5 hover:bg-white/20" aria-label="Previous photo">
              <ChevronLeft className="size-6" />
            </button>
            <button onClick={() => go(1)} className="absolute right-4 rounded-full bg-white/10 p-2.5 hover:bg-white/20" aria-label="Next photo">
              <ChevronRight className="size-6" />
            </button>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 px-5 py-3 text-[0.8125rem] text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <CalendarClock className="size-4" /> {p.takenAt ? `Taken ${formatStamp(p.takenAt)}` : `Uploaded ${formatStamp(p.createdAt)}`}
        </span>
        {p.author && (
          <span className="inline-flex items-center gap-1.5">
            <User className="size-4" /> {p.author}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="size-4" />
          {p.lat !== null && p.lon !== null ? `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` : "No location in photo"}
        </span>
        {p.width && p.height && (
          <span>
            {p.width} x {p.height} px, {formatBytes(p.sizeBytes)}
          </span>
        )}
      </div>
    </div>,
    document.body,
  );
}

const formatStamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
