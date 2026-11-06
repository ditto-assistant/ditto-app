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

  it("shows Instant only to users with their own enabled Instant key", () => {
    // Ditto holds no platform Instant key, so there is nothing to browse or
    // route without the user's own.
    expect(providerCatalogEnabled(undefined, "instant")).toBe(false)
    expect(providerCatalogEnabled(baseKeys, "instant")).toBe(false)
    expect(providerCatalogEnabled([key("instant")], "instant")).toBe(true)
    expect(
      providerCatalogEnabled([{ ...key("instant"), enabled: false }], "instant")
    ).toBe(false)
    expect(
      providerCatalogEnabled(
        [{ ...key("instant"), configured: false }],
        "instant"
      )
    ).toBe(false)
  })

  it("lists OpenRouter first, then specialty providers, then the rest", () => {
    const catalogs = userEnabledProviderCatalogs(undefined)

    expect(catalogs).toEqual([
      { id: "openrouter", label: "OpenRouter", enabled: true },
      { id: "engy", label: "Engy", enabled: true },
      { id: "instant", label: "Instant", enabled: false },
      { id: "gm", label: "GM", enabled: true },
      { id: "chutes", label: "Chutes", enabled: true },
      { id: "openai", label: "OpenAI", enabled: true },
      { id: "anthropic", label: "Anthropic", enabled: true },
      { id: "google-ai", label: "Google AI Studio", enabled: true },
    ])
  })
})
