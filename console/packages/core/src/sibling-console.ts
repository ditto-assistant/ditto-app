import { previewServiceURL } from "./preview-environment";
/** Mirrors `ConsoleRoom` in the UI package; core cannot depend on it. */
export type ConsoleRoom = "admin" | "developer";

/**
 * The URL of the other console for the same resource. Production hosts map to
 * the canonical domains; a Cloudflare preview swaps the worker name so a PR
 * preview links to its sibling preview; localhost swaps the port pairs used by
 * `dev:*`, the simulators and `bun run qa`. Anything else falls back to
 * production.
 */
export function siblingConsoleURL(
  target: ConsoleRoom,
  path: string,
  location: { hostname: string; port: string; protocol: string } = window.location,
): string {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  const host = location.hostname;
  if (import.meta.env.MODE === "simulator" || import.meta.env.VITE_SIMULATOR === "true") {
    const urls = (
      globalThis as typeof globalThis & {
        __CONSOLE_SIMULATOR_URLS__?: Partial<Record<ConsoleRoom, string>>;
      }
    ).__CONSOLE_SIMULATOR_URLS__;
    // A missing sibling in this session must not open an unrelated fixed port.
    if (urls) return urls[target] ? urls[target] + suffix : "#";
  }
  const canonical = previewServiceURL(target === "developer" ? "platform" : "admin", host);
  if (canonical) return canonical + suffix;
  if (host === "localhost" || host === "127.0.0.1") {
    const port = LOCAL_PORTS[target][location.port] ?? (target === "admin" ? "3100" : "3200");
    return `${location.protocol}//${host}:${port}${suffix}`;
  }
  const worker = target === "admin" ? "console-admin" : "console-platform";
  const other = target === "admin" ? "console-platform" : "console-admin";
  if (host.endsWith(".workers.dev") && host.includes(other)) {
    return `https://${host.replace(other, worker)}${suffix}`;
  }
  return `https://${target === "admin" ? "admin" : "developer"}.heyditto.ai${suffix}`;
}

/** Port of the target console, keyed by the port the current console runs on. */
const LOCAL_PORTS: Record<ConsoleRoom, Record<string, string>> = {
  admin: { "3200": "3100", "3250": "3150", "3259": "3159", "3592": "3591" },
  developer: { "3100": "3200", "3150": "3250", "3159": "3259", "3591": "3592" },
};
