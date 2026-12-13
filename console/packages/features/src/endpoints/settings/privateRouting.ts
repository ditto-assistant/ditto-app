import type { PrivateUpstreamRoutingPolicy } from "@heyditto/api-client";

export const PRIVATE_ROUTING_OPTION = "private_upstream_routing";

export type PrivateUpstreamRoute = PrivateUpstreamRoutingPolicy["routes"][number];
export type PrivateUpstreamPolicy = PrivateUpstreamRoutingPolicy;

export function routeIdentity(route: PrivateUpstreamRoute) {
  return route.sourceId ? `source:${route.sourceId}` : `key:${route.keyId ?? ""}`;
}

export function privateRoutingOf(options: Record<string, unknown>): PrivateUpstreamPolicy {
  const raw = options[PRIVATE_ROUTING_OPTION];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { enabled: false, routes: [] };
  const policy = raw as PrivateUpstreamPolicy;
  return {
    enabled: policy.enabled === true,
    routes: Array.isArray(policy.routes) ? policy.routes.map((route) => ({ ...route })) : [],
  };
}

export function privateRoutingError(policy: PrivateUpstreamPolicy, allowed: ReadonlySet<string>) {
  if (policy.enabled && policy.routes.length === 0) return "Choose at least one upstream.";
  if (
    policy.routes.some(
      (route) => route.fallbackOnly !== undefined && typeof route.fallbackOnly !== "boolean",
    )
  )
    return "The fallback-only flag must be true or false.";
  if (policy.enabled && policy.routes.every((route) => route.fallbackOnly))
    return "Choose at least one primary upstream.";
  if (policy.routes.length > 16) return "Choose no more than 16 upstreams.";
  const seen = new Set<string>();
  for (const route of policy.routes) {
    const id = routeIdentity(route);
    if (Boolean(route.keyId) === Boolean(route.sourceId))
      return "Choose one source for each upstream.";
    if (policy.enabled && !allowed.has(id))
      return "An upstream is no longer available. Remove it or restore its key selection first.";
    if (seen.has(id)) return "Choose each upstream only once.";
    seen.add(id);
    if (!Number.isInteger(route.weight) || route.weight < 1 || route.weight > 100)
      return "Each weight must be a whole number from 1 to 100.";
    const cap = route.sourceId === "impala-review" ? 200 : 6000;
    if (
      route.requestsPerMinute !== undefined &&
      (!Number.isInteger(route.requestsPerMinute) ||
        route.requestsPerMinute < 1 ||
        route.requestsPerMinute > cap)
    )
      return `The request limit must be a whole number from 1 to ${cap} per minute.`;
    if (
      route.model !== undefined &&
      (typeof route.model !== "string" || route.model.length > 200 || !route.model.trim())
    )
      return "Choose a valid upstream model, or clear the override.";
  }
  return "";
}

export function routeShare(route: PrivateUpstreamRoute, routes: PrivateUpstreamRoute[]) {
  if (route.fallbackOnly) return "Fallback only";
  const total = routes.reduce(
    (sum, row) =>
      sum + (!row.fallbackOnly && Number.isFinite(row.weight) && row.weight > 0 ? row.weight : 0),
    0,
  );
  return total > 0 && Number.isFinite(route.weight) && route.weight > 0
    ? `${((100 * route.weight) / total).toFixed(1)}%`
    : "Unavailable";
}
