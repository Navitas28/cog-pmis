import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** The scene's background (Scene.tsx), for the states drawn before or instead of it. */
export const SCENE_BG = "bg-[#f5f6fa]";

const BAR = "animate-pulse rounded-full bg-white/80 ring-1 ring-black/[0.04]";

/**
 * The 3D space while the model loads: the scene's own background with the chrome's outline in place (path, mode, views,
 * slider) and a soft massing silhouette, so the page never flashes a blank canvas and nothing jumps when it arrives.
 */
export function SpaceSkeleton({ kind }: { kind: "stack" | "corridor" | null }): ReactNode {
  return (
    <div className={cn("relative h-full w-full overflow-hidden", SCENE_BG)} data-testid="space-skeleton" aria-busy="true" aria-label="Loading the 3D model">
      <div
        aria-hidden
        className="absolute inset-0 opacity-70 [background-image:linear-gradient(#e6e7ef_1px,transparent_1px),linear-gradient(90deg,#e6e7ef_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]"
      />
      <div aria-hidden className="absolute inset-0 grid place-items-center">
        {kind === "corridor" ? (
          <div className="h-10 w-[60%] -rotate-6 animate-pulse rounded-full bg-gradient-to-r from-brand-100 via-brand-50 to-brand-100" />
        ) : (
          <div className="flex flex-col-reverse items-center gap-1.5">
            {Array.from({ length: 9 }, (_, i) => (
              <div
                key={i}
                className="h-6 w-44 animate-pulse rounded-md bg-gradient-to-r from-white to-brand-50 ring-1 ring-brand-100"
                style={{ animationDelay: `${i * 90}ms` }}
              />
            ))}
          </div>
        )}
      </div>
      <div className="absolute left-4 top-4 space-y-3">
        <div className={cn(BAR, "h-9 w-64")} />
        <div className={cn(BAR, "h-11 w-[26rem] max-w-[60vw] rounded-2xl")} />
      </div>
      <div className="absolute right-4 top-4 flex gap-2">
        <div className={cn(BAR, "h-10 w-72")} />
        <div className={cn(BAR, "h-10 w-40")} />
      </div>
      <div className={cn(BAR, "absolute inset-x-4 bottom-3 h-[4.25rem] rounded-2xl")} />
    </div>
  );
}
