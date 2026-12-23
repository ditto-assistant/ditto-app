import type { KeyStorageStatus } from "@/api/keyStorage"

export const PROVIDER_CATALOG_ORDER = [
  "openrouter",
  "engy",
  "instant",
  "gm",
  "chutes",
  "openai",
  "anthropic",
  "google-ai",
] as const

export type ProviderCatalogID = (typeof PROVIDER_CATALOG_ORDER)[number]

export interface ProviderCatalogStatus {
  id: ProviderCatalogID
  label: string
  enabled: boolean
}

export function providerCatalogLabel(id: ProviderCatalogID) {
  switch (id) {
    case "openrouter":
      return "OpenRouter"
    case "gm":
      return "GM"
    case "openai":
      return "OpenAI"
    case "anthropic":
      return "Anthropic"
    case "chutes":
      return "Chutes"
    case "engy":
      return "Engy"
    case "instant":
      return "Instant"
    case "google-ai":
      return "Google AI Studio"
  }
}

export function userEnabledProviderCatalogs(
  keys: KeyStorageStatus[] | undefined
): ProviderCatalogStatus[] {
  return PROVIDER_CATALOG_ORDER.map((id) => ({
    id,
    label: providerCatalogLabel(id),
    enabled: providerCatalogEnabled(keys, id),
  }))
}

// Every provider catalog is available to every user: without a user key the
// backend routes through Ditto-owned provider keys and bills in Ditto tokens;
// a configured + enabled user key switches that provider to BYOK routing.
// Instant (SN46) is the exception: Ditto holds no platform Instant key, so its
// catalog is listed (and its models routed) only with the user's own key.
export function providerCatalogEnabled(
  keys: KeyStorageStatus[] | undefined,
  id: ProviderCatalogID
) {
  if (id === "instant") return providerCatalogHasOwnKey(keys, id)
  return true
}

/**
 * Whether the caller's own original key serves this catalog. A plan without
 * manual model selection may only browse such catalogs.
 */
export function providerCatalogHasOwnKey(
  keys: KeyStorageStatus[] | undefined,
  id: ProviderCatalogID
) {
  const provider = id === "anthropic" ? "claude" : id
  return (keys ?? []).some(
    (key) =>
      key.provider === provider &&
      key.label === "" &&
      key.enabled &&
      key.configured
  )
}
