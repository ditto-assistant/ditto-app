import { describe, expect, it } from "vitest"
import type { KeyStorageStatus } from "@/api/keyStorage"
import {
  providerCatalogEnabled,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"

const key = (provider: string): KeyStorageStatus => ({
  provider,
  configured: true,
  enabled: true,
  id: "",
  label: "",
  modelAllow: [],
  modelDeny: [],
})

const baseKeys: KeyStorageStatus[] = [
  key("gm"),
  key("openai"),
  key("claude"),
  key("chutes"),
  key("engy"),
  key("google-ai"),
]

describe("provider catalog visibility", () => {
  it("shows every provider catalog to every user, with or without keys", () => {
    expect(providerCatalogEnabled(undefined, "openrouter")).toBe(true)
    expect(providerCatalogEnabled(undefined, "gm")).toBe(true)
    expect(providerCatalogEnabled(undefined, "openai")).toBe(true)
    expect(providerCatalogEnabled(undefined, "anthropic")).toBe(true)
    expect(providerCatalogEnabled(undefined, "chutes")).toBe(true)
    expect(providerCatalogEnabled(undefined, "engy")).toBe(true)
    expect(providerCatalogEnabled(baseKeys, "gm")).toBe(true)
  })

  it("lists OpenRouter first, then specialty providers, then the rest", () => {
    const catalogs = userEnabledProviderCatalogs(undefined)

    expect(catalogs).toEqual([
      { id: "openrouter", label: "OpenRouter", enabled: true },
      { id: "engy", label: "Engy", enabled: true },
      { id: "gm", label: "GM", enabled: true },
      { id: "chutes", label: "Chutes", enabled: true },
      { id: "openai", label: "OpenAI", enabled: true },
      { id: "anthropic", label: "Anthropic", enabled: true },
      { id: "google-ai", label: "Google AI Studio", enabled: true },
    ])
  })
})
