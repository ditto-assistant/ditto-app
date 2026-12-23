import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/services"
import { modelDataPolicy, routedWithDittoPrivacy } from "./modelDataPolicy"

type Fields = Parameters<typeof modelDataPolicy>[0]

const model = (fields: Partial<Fields>): Fields => ({
  name: "openai/gpt-6-luna" as LLMModel["name"],
  openrouterName: "openai/gpt-6-luna",
  catalogProvider: "openrouter",
  zeroDataRetentionSupported: false,
  ...fields,
})

// DITTO-2772: Ditto-funded calls always deny data collection, and ZDR-badged
// models also request zero retention; prefix-picked providers keep their own
// terms.
describe("modelDataPolicy", () => {
  it("separates ZDR, no-training and provider terms", () => {
    expect(modelDataPolicy(model({ zeroDataRetentionSupported: true }))).toBe(
      "zero-retention"
    )
    expect(modelDataPolicy(model({}))).toBe("no-training")
    expect(
      modelDataPolicy(
        model({
          name: "gm/gpt-6-luna" as LLMModel["name"],
          openrouterName: "gm/gpt-6-luna",
          catalogProvider: "gm",
        })
      )
    ).toBe("provider-terms")
  })

  it("treats vendor catalogs as Ditto-routed and prefix catalogs as not", () => {
    for (const catalogProvider of [
      "openrouter",
      "openai",
      "anthropic",
    ] as const)
      expect(routedWithDittoPrivacy(model({ catalogProvider }))).toBe(true)
    for (const catalogProvider of [
      "gm",
      "chutes",
      "engy",
      "instant",
      "google-ai",
    ] as const)
      expect(routedWithDittoPrivacy(model({ catalogProvider }))).toBe(false)
  })

  it("falls back to the model name when openrouterName is empty", () => {
    expect(
      routedWithDittoPrivacy(
        model({
          name: "chutes/foo" as LLMModel["name"],
          openrouterName: "",
          catalogProvider: undefined,
        })
      )
    ).toBe(false)
  })

  it("says nothing it cannot back up when a prefix provider has no metadata", () => {
    expect(
      modelDataPolicy(
        model({
          name: "chutes/foo" as LLMModel["name"],
          openrouterName: "chutes/foo",
          catalogProvider: "chutes",
          zeroDataRetentionSupported: undefined,
        })
      )
    ).toBe("unknown")
  })
})
