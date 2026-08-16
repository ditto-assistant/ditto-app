import type { KeyStorageStatus } from "@/api/keyStorage"

export const PROVIDER_CATALOG_ORDER = [
  "engy",
  "gm",
  "chutes",
  "openrouter",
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
export function providerCatalogEnabled(
  _keys: KeyStorageStatus[] | undefined,
  _id: ProviderCatalogID
) {
  return true
}
