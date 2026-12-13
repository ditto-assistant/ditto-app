import { fetchDitto } from "@heyditto/console-core";
import type { EntitlementsResponse, EntitlementUsage } from "./types";

export const RESOURCE_DEDICATED_GRAPH = "dedicated_graph";
export const RESOURCE_APP = "app";
export const RESOURCE_COMPANY = "company";
export const RESOURCE_INFERENCE_ENDPOINT = "inference_endpoint";
export const UNLIMITED = -1;

export const accountAPI = {
  async entitlements(): Promise<EntitlementsResponse> {
    const res = await fetchDitto<Partial<EntitlementsResponse>>("/api/v5/entitlements");
    return { tier: res.tier ?? 0, entitlements: res.entitlements ?? [] };
  },
  features() {
    return fetchDitto<Record<string, boolean>>("/api/v5/features");
  },
  backroomAccess() {
    return fetchDitto<Record<string, unknown>>("/api/v5/admin/backroom-access");
  },
};

export function usageFor(data: EntitlementsResponse | undefined, resource: string) {
  return data?.entitlements.find((e) => e.resource === resource);
}

export function atLimit(usage: EntitlementUsage | undefined) {
  if (!usage || usage.limit === UNLIMITED) return false;
  return usage.used >= usage.limit;
}

export function usageLabel(usage: EntitlementUsage | undefined) {
  if (!usage) return null;
  if (usage.limit === UNLIMITED) return `${usage.used} · unlimited`;
  return `${usage.used} of ${usage.limit}`;
}

export function tierName(tier: number) {
  switch (tier) {
    case 0:
      return "Free";
    case 1:
      return "Spark";
    case 2:
      return "Strong";
    case 3:
      return "Hero";
    default:
      return `Tier ${tier}`;
  }
}
