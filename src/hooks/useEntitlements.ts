import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  EntitlementsResponseSchema,
  type EntitlementUsage,
} from "@/api/entitlements"

// useEntitlements fetches the caller's plan tier + per-resource limit/usage
// (GET /api/v5/entitlements). The FE uses it to render "X of Y" counts, disable
// create controls at the cap, and show upgrade prompts. Limits are also enforced
// server-side (402 on create), so this is purely for UX — never the gate itself.
export function useEntitlements() {
  return useDittoQuery({
    queryKey: "entitlements",
    url: "/api/v5/entitlements",
    schema: EntitlementsResponseSchema,
    staleTime: 30 * 1000,
  })
}

/** Pull one resource's usage from the entitlements list. */
export function usageFor(
  data: { entitlements: EntitlementUsage[] } | undefined,
  resource: string
): EntitlementUsage | undefined {
  return data?.entitlements.find((e) => e.resource === resource)
}
