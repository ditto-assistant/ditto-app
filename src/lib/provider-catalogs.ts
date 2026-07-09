import type { KeyStorageStatus } from "@/api/keyStorage"

export const PROVIDER_CATALOG_ORDER = [
  "openrouter",
  "chatgpt",
  "gm",
  "openai",
  "anthropic",
  "chutes",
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
    case "chatgpt":
      return "ChatGPT"
    case "gm":
      return "GM"
    case "openai":
      return "OpenAI"
    case "anthropic":
      return "Anthropic"
    case "chutes":
      return "Chutes"
  }
}

export function userEnabledProviderCatalogs(
  keys: KeyStorageStatus[] | undefined,
  chatGPTAuthenticated = false
): ProviderCatalogStatus[] {
  return PROVIDER_CATALOG_ORDER.map((id) => ({
    id,
    label: providerCatalogLabel(id),
    enabled: providerCatalogEnabled(keys, id, chatGPTAuthenticated),
  }))
}

export function providerCatalogEnabled(
  keys: KeyStorageStatus[] | undefined,
  id: ProviderCatalogID,
  chatGPTAuthenticated = false
) {
  if (id === "openrouter") return true
  if (id === "chatgpt") return chatGPTAuthenticated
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
