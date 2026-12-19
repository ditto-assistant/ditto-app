import { QueryClientProvider } from "@tanstack/solid-query";
import { createRouter, RouterProvider } from "@tanstack/solid-router";
import { render } from "solid-js/web";
import {
  AuthProvider,
  installSimulatorControls,
  isSimulator,
  queryClient,
} from "@heyditto/console-core";
import { installSimulatorRouteLog } from "@heyditto/console-features";
import { PageSkeleton } from "@heyditto/console-ui";
import "@heyditto/console-ui/styles.css";
import { routeTree } from "./routeTree.gen";

// Routes are code-split. The shell's links preload on hover/focus (see
// ConsoleFrame's onPreload); `intent` does the same for any router <Link>.
const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPendingMs: 0,
  defaultPendingMinMs: 0,
  defaultPendingComponent: () => (
    <div class="page" role="status" aria-busy="true">
      <p>Loading page…</p>
      <PageSkeleton />
    </div>
  ),
});

// Simulator mode (bun run simulator): stub identity against the mock API,
// window.__sim controls, route + failed-request logging. Folded away in prod.
if (isSimulator()) {
  installSimulatorControls();
  installSimulatorRouteLog(router);
}

if (import.meta.env.MODE === "simulator" || import.meta.env.VITE_SIMULATOR === "true") {
  void import("@heyditto/console-core/devtools").then(({ installConsoleDevtools }) =>
    installConsoleDevtools(),
  );
}

declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

render(
  () => (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  ),
  document.getElementById("root")!,
);
