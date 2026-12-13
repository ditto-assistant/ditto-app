import { isSimulator } from "@heyditto/console-core";

type SubscribableRouter = {
  navigate: (options: { to: string }) => Promise<void>;
  history: { push: (path: string) => void };
  subscribe: (
    event: "onResolved",
    listener: (event: { toLocation: { href: string }; fromLocation?: { href: string } }) => void,
  ) => () => void;
};

/**
 * Log every resolved navigation as `[sim] route <href>` so an agent tailing
 * the browser console (or Playwright) can follow where the app went.
 */
export function installSimulatorRouteLog(router: SubscribableRouter) {
  if (!isSimulator()) return;
  // Client-side navigation handle for the navigation-stability audit and
  // agents: a full page load would hide exactly the remounts it looks for.
  (window as { __consoleRouter?: SubscribableRouter }).__consoleRouter = router;
  router.subscribe("onResolved", (event) => {
    const from = event.fromLocation?.href;
    console.info(`[sim] route ${event.toLocation.href}${from ? ` (from ${from})` : ""}`);
  });
}
