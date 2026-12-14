import { Link } from "@tanstack/react-router";
import { Box } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * "Open in 3D": a pill link to the project's 3D view, optionally focused on a node. Light on purpose: screens outside
 * the 3D view import it, and three.js must stay out of their bundle (ADR 0027).
 */
export function OpenIn3dLink({
  projectId,
  nodeId,
  floating,
  className,
}: {
  projectId: string;
  nodeId?: string;
  floating?: boolean;
  className?: string;
}): ReactNode {
  return (
    <Link
      to="/projects/$projectId/space"
      params={{ projectId }}
      search={nodeId ? { node: nodeId } : {}}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium text-brand-600 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
        floating
          ? "bg-white/95 shadow-md ring-1 ring-black/5 hover:bg-white hover:text-brand-700"
          : "border border-line bg-white hover:border-brand-200 hover:bg-brand-50",
        className,
      )}
    >
      <Box className="size-4" aria-hidden />
      Open in 3D
    </Link>
  );
}
