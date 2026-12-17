// Inter is self-hosted, so the app looks the same on every machine and in the help videos.
import "@fontsource-variable/inter";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ToastProvider } from "./components/overlay";
import { gapConflicts } from "./lib/gap-conflicts";
import { createQueryClient } from "./lib/query-client";
import { router } from "./router";
import "./styles.css";

const queryClient = createQueryClient({ onGapConflict: gapConflicts.publish });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
