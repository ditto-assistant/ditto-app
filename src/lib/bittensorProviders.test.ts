import { describe, expect, it } from "vitest"
import {
  bittensorProviderID,
  bittensorProviderLabel,
} from "./bittensorProviders"

describe("bittensorProviderLabel", () => {
  it.each([
    ["chutes", "Chutes (SN64)"],
    ["gm", "GM (SN28)"],
    ["engy", "Engy"],
    ["instant", "Instant (SN46)"],
  ])("names %s with its subnet", (provider, label) => {
    expect(bittensorProviderLabel(provider)).toBe(label)
  })

  it("reads a person's own key and any case as the same provider", () => {
    expect(bittensorProviderLabel("chutes-byok")).toBe("Chutes (SN64)")
    expect(bittensorProviderLabel("GM")).toBe("GM (SN28)")
    expect(bittensorProviderID(" Engy-BYOK ")).toBe("engy")
  })

  it.each([
    "openrouter",
    "openai",
    "anthropic",
    "google-ai",
    "",
    undefined,
    null,
    "gm-chutes",
    "toString",
    "__proto__",
  ])("is null for %s", (provider) => {
    expect(bittensorProviderLabel(provider)).toBeNull()
    expect(bittensorProviderID(provider)).toBeNull()
  })
})
