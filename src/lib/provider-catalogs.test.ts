import { describe, expect, it } from "vitest"
import type { KeyStorageStatus } from "@/api/keyStorage"
import {
  providerCatalogEnabled,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"

const baseKeys: KeyStorageStatus[] = [
  { provider: "gm", configured: true, enabled: true },
  { provider: "openai", configured: true, enabled: true },
  { provider: "claude", configured: true, enabled: true },
  { provider: "chutes", configured: true, enabled: true },
]

describe("provider catalog visibility", () => {
  it("always shows OpenRouter, even before user keys are loaded", () => {
    expect(providerCatalogEnabled(undefined, "openrouter")).toBe(true)
  })

  it("hides direct provider catalogs until their key is configured and enabled", () => {
    expect(providerCatalogEnabled(undefined, "chatgpt")).toBe(false)
    expect(providerCatalogEnabled(undefined, "gm")).toBe(false)
    expect(
      providerCatalogEnabled(
        [{ provider: "gm", configured: true, enabled: false }],
        "gm"
      )
    ).toBe(false)
    expect(
      providerCatalogEnabled(
        [{ provider: "gm", configured: false, enabled: true }],
        "gm"
      )
    ).toBe(false)
    expect(providerCatalogEnabled(baseKeys, "gm")).toBe(true)
  })

  it("maps the stored Claude key to the Anthropic catalog", () => {
    expect(providerCatalogEnabled(baseKeys, "anthropic")).toBe(true)
  })

  it("shows ChatGPT only when the OAuth session is authenticated", () => {
    expect(providerCatalogEnabled(baseKeys, "chatgpt", false)).toBe(false)
    expect(providerCatalogEnabled(baseKeys, "chatgpt", true)).toBe(true)
  })

  it("maps enabled keys to provider catalogs in OpenRouter-first order", () => {
    const catalogs = userEnabledProviderCatalogs(
      baseKeys.map((key) =>
        key.provider === "claude" ? { ...key, enabled: false } : key
      )
    )

    expect(catalogs).toEqual([
      { id: "openrouter", label: "OpenRouter", enabled: true },
      { id: "chatgpt", label: "ChatGPT", enabled: false },
      { id: "gm", label: "GM", enabled: true },
      { id: "openai", label: "OpenAI", enabled: true },
      { id: "anthropic", label: "Anthropic", enabled: false },
      { id: "chutes", label: "Chutes", enabled: true },
    ])
  })
})
