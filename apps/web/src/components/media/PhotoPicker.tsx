import { Camera, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_UPLOAD, photoProblem } from "@/lib/uploads";

/**
 * Photos picked but not yet sent (ADR 0008), with the camera on a phone. Refused files are said at once, with the
 * limits under the pictures when `showLimits` is set. While `progress` (0 to 1) is given the photos are going up:
 * a bar shows it and nothing can be added or removed.
 */
export function PhotoPicker({
  files,
  onChange,
  label = "Add photos",
  progress = null,
  showLimits = false,
  size = "md",
}: {
  files: File[];
  onChange: (files: File[]) => void;
  label?: string;
  progress?: number | null;
  showLimits?: boolean;
  size?: "md" | "lg";
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const sending = progress !== null;
  const box = size === "lg" ? "size-20" : "size-16";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {files.map((f, i) => (
          <span key={`${f.name}-${i}`} className={cn("relative", box)} title={f.name}>
            <span className="block size-full overflow-hidden rounded-lg border border-line">
              <img src={previews[i]} alt={f.name} className="size-full object-cover" />
              {sending && <span className="absolute inset-x-0 bottom-0 h-1 bg-brand-600 transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />}
            </span>
            {!sending && (
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => onChange(files.filter((_, n) => n !== i))}
                className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-line bg-white text-muted hover:text-ink"
              >
                <X className="size-3" />
              </button>
            )}
          </span>
        ))}
        {files.length < MAX_PHOTOS_PER_UPLOAD && (
          <label
            className={cn(
              "grid cursor-pointer place-items-center rounded-lg border border-dashed border-brand-200 text-brand-600 hover:bg-brand-50 focus-within:outline-2 focus-within:outline-brand-500",
              box,
              sending && "pointer-events-none opacity-50",
            )}
          >
            <Camera className="size-5" />
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              multiple
              disabled={sending}
              className="sr-only"
              aria-label={label}
              onChange={(e) => {
                const picked = [...(e.target.files ?? [])];
                e.target.value = "";
                setProblem(picked.map(photoProblem).find(Boolean) ?? null);
                onChange([...files, ...picked.filter((f) => !photoProblem(f))].slice(0, MAX_PHOTOS_PER_UPLOAD));
              }}
            />
          </label>
        )}
      </div>
      {problem && <p className="mt-1 text-[0.8125rem] text-bad">{problem}</p>}
      {showLimits && (
        <p className="mt-1 text-[0.8125rem] text-muted">
          Up to {MAX_PHOTOS_PER_UPLOAD} photos, JPEG, PNG or WebP, {MAX_PHOTO_BYTES / 1024 / 1024} MB each.
        </p>
      )}
    </div>
  );
}
