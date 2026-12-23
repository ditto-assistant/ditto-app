import {
  type ProviderCatalogID,
  providerCatalogLabel,
} from "@/lib/provider-catalogs"

/**
 * The inference providers that run on the Bittensor network, keyed by the
 * provider id a reply's execution provenance carries (`finalProvider`).
 * Mirrors backend `bittensorProvider` (pkg/api/v2/chat_bittensor.go), which
 * counts GM (SN28), Chutes (SN64), Engy and Instant (SN46). Engy has no
 * subnet number to show.
 */
const BITTENSOR_SUBNETS = {
  chutes: 64,
  gm: 28,
  engy: undefined,
  instant: 46,
} as const satisfies Partial<Record<ProviderCatalogID, number | undefined>>

export type BittensorProviderID = keyof typeof BITTENSOR_SUBNETS

/**
 * The Bittensor provider behind a provenance id, or null for any other.
 * A person's own key reports `<id>-byok`; case is not significant.
 */
export function bittensorProviderID(
  provider: string | null | undefined
): BittensorProviderID | null {
  const id = (provider ?? "")
    .trim()
    .toLowerCase()
    .replace(/-byok$/, "")
  return Object.hasOwn(BITTENSOR_SUBNETS, id)
    ? (id as BittensorProviderID)
    : null
}

/**
 * The provider's readable name with its subnet: "Chutes (SN64)",
 * "GM (SN28)", "Engy". Null when the provider is not on Bittensor.
 */
export function bittensorProviderLabel(
  provider: string | null | undefined
): string | null {
  const id = bittensorProviderID(provider)
  if (!id) return null
  const subnet = BITTENSOR_SUBNETS[id]
  const name = providerCatalogLabel(id)
  return subnet === undefined ? name : `${name} (SN${subnet})`
}
