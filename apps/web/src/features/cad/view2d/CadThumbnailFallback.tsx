import { Download } from "lucide-react";

/** What the 2D viewer shows when it cannot draw: the thumbnail made by the server, the reason and the download. */
export function CadThumbnailFallback({ thumbnailUrl, downloadUrl, title, reason }: { thumbnailUrl: string | null; downloadUrl: string; title: string; reason: string }) {
  return (
    <div role="group" aria-label={title} data-testid="cad-fallback" className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-brand-200 px-6 py-8 text-center">
      {thumbnailUrl ? <img src={thumbnailUrl} alt={`Picture of ${title}`} className="max-h-[50vh] max-w-full rounded border border-line bg-white" /> : null}
      <p className="text-sm text-muted">{reason}</p>
      <a href={downloadUrl} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
        <Download className="size-4" /> Download the file
      </a>
    </div>
  );
}
