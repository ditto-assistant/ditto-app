import { previewEnvironmentID, previewServiceURL } from "./preview-environment";

/**
 * Extra `connect-src` entries this response may allow, beyond the enumerated
 * production and staging backends.
 *
 * There are three ways a console reaches a backend that is not in the static
 * list, and only the first is a canonical PR environment:
 *
 *  1. A canonical `pr-<N>-<service>.heyditto.ai` host talks to its own
 *     `pr-<N>-api`. Exactly one origin, derived from the host — the tightest
 *     case, and the one the controller provisions.
 *  2. A Cloudflare preview channel (`*.omni-aura.workers.dev`) picks a backend
 *     at runtime with `?apiBase=`, which may be any staging lane or any
 *     `pr-<N>`/`be-<N>` lane. The response cannot know which, so the whole
 *     first-party domain is allowed — on preview channels only.
 *  3. Local development points at a local backend on an arbitrary port.
 *
 * Backend-only (`be-<N>`) lanes have no frontend of their own, so they are only
 * ever reached through (2) or (3) — which is why enumerating canonical hosts
 * alone left them unreachable, and a backend PR could not be QA'd from a console.
 *
 * Production hosts get nothing added, ever. That is enforced here rather than
 * assumed of the edge: the request's own hostname decides, and the controller's
 * `X-Ditto-Preview-Host` header is consulted only once the real hostname has
 * already proven this is not production. A header cannot promote a host.
 */
export function previewConnectSources(request: Request, service: "admin" | "platform"): string[] {
  const host = previewHost(request);
  if (!host) return [];

  const id = previewEnvironmentID(host);
  if (id && host === `pr-${id}-${service}.heyditto.ai`) {
    const api = previewServiceURL("api", host);
    return api ? [api] : [];
  }
  // A preview channel selects its backend at runtime, so the exact origin is not
  // knowable here. Scoped to our own domain, and never granted to production.
  if (isPreviewChannel(host)) return ["https://*.heyditto.ai"];
  if (isLocalHost(host)) {
    return ["https://*.heyditto.ai", "http://localhost:*", "http://127.0.0.1:*"];
  }
  return [];
}

/**
 * The hostname this response's policy is computed for, or null on production.
 *
 * The controller proxies a preview's static assets, so the Worker's own URL is
 * not always the browser's address, and `X-Ditto-Preview-Host` carries the real
 * one. But that header is attacker-supplied on any request the edge does not
 * strip, and nothing in this repository can guarantee that stripping. Trusting
 * it unconditionally let `X-Ditto-Preview-Host: localhost` on
 * `https://developer.heyditto.ai/` widen production's CSP to the viewer's
 * loopback and to every first-party subdomain — and because the Worker sends no
 * `Vary` for it, a cache in front would then serve that policy to everyone.
 *
 * So the real hostname is the gate. The header can only ever name a *different*
 * preview host, never turn a production host into one.
 */
function previewHost(request: Request): string | null {
  const actual = new URL(request.url).hostname.toLowerCase();
  const isPreview =
    previewEnvironmentID(actual) !== null || isPreviewChannel(actual) || isLocalHost(actual);
  if (!isPreview) return null;
  // A canonical PR host already identifies both the service and the backend.
  if (previewEnvironmentID(actual) !== null) return actual;
  const forwarded = request.headers.get("X-Ditto-Preview-Host");
  return forwarded ? forwarded.toLowerCase() : actual;
}

/**
 * Routing hint only: controller strips credentials before proxying static assets.
 *
 * Kept for the canonical single-origin case; prefer previewConnectSources.
 */
export function previewAPIConnectSource(
  request: Request,
  service: "admin" | "platform",
): string | null {
  const host = previewHost(request);
  if (!host) return null;
  const id = previewEnvironmentID(host);
  if (!id || host !== `pr-${id}-${service}.heyditto.ai`) return null;
  return previewServiceURL("api", host);
}

function isPreviewChannel(hostname: string) {
  return hostname.endsWith(".omni-aura.workers.dev");
}

function isLocalHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}
