/**
 * Renders a component to HTML on the server, inside the app's providers, for component tests without a browser
 * (`*.test.tsx`). The API is mocked by seeding the query cache with what each endpoint would answer; any request that
 * reaches the network fails the test.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { vi } from "vitest";
import { meQueryKey } from "@/features/auth/session";
import type { Me } from "@/lib/types";

/** A signed-in person; `test` marks their company as a test company (ADR 0028). */
export function makeMe({ test = false, role = "admin" }: { test?: boolean; role?: Me["role"] } = {}): Me {
  return {
    identity: { id: "i1", name: "Asha Rao", email: "asha@example.com" },
    tenant: { id: "t1", code: "qa1", name: "Test company qa1", labelOverrides: {}, demo: false, test },
    role,
    access: { role: { key: role, name: null, system: true }, allProjects: role === "admin", permissions: {}, fields: [] },
  };
}

/**
 * Renders `ui` as the page of the route `path` (a router path such as `/projects/$projectId/boq`), opened at `url`.
 * `data` seeds the query cache: query key to response.
 */
export async function renderAt({ ui, path, url, me, data = [] }: { ui: () => ReactNode; path: string; url: string; me: Me | null; data?: [readonly unknown[], unknown][] }): Promise<string> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      throw new Error(`Unexpected request in a component test: ${String(input)}`);
    }),
  );
  vi.stubGlobal("localStorage", memoryStorage());
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(meQueryKey, me);
  for (const [key, value] of data) qc.setQueryData(key, value);

  const root = createRootRoute({ component: Outlet });
  const Ui = () => <>{ui()}</>;
  // An index route (`/projects/$projectId/`) is the "/" child of its layout, as in the app's router.
  const isIndex = path !== "/" && path.endsWith("/");
  const layout = createRoute({ getParentRoute: () => root, path: isIndex ? path.slice(0, -1) : path, component: isIndex ? Outlet : Ui });
  const routeTree = isIndex ? root.addChildren([layout.addChildren([createRoute({ getParentRoute: () => layout, path: "/", component: Ui })])]) : root.addChildren([layout]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [url] }) });
  await router.load();
  const html = renderToString(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  // React falls back to client rendering on an error and writes it into the HTML instead of throwing.
  const failed = /data-msg="([^"]*)"/.exec(html);
  if (failed) throw new Error(failed[1]);
  return html;
}

/** A browser's storage, for components that remember a choice (the sidebar's collapsed state). */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}
