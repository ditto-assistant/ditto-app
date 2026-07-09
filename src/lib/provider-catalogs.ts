import type { KeyStorageStatus } from "@/api/keyStorage"

export const PROVIDER_CATALOG_ORDER = [
  "openrouter",
  "gm",
  "openai",
  "anthropic",
  "chutes",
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

export function providerCatalogEnabled(
  keys: KeyStorageStatus[] | undefined,
  id: ProviderCatalogID
) {
  if (id === "openrouter") return true
  return (
    keys?.some(
      (key) =>
        key.provider === catalogKeyProvider(id) &&
        key.configured === true &&
        key.enabled === true
    ) ?? false
  )
}

function catalogKeyProvider(id: ProviderCatalogID) {
  if (id === "anthropic") return "claude"
  return id
}
