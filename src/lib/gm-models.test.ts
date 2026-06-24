import { describe, expect, it } from "vitest"
import { gmModelToLLMModel, isGMModelId } from "@/lib/gm-models"

describe("GM model helpers", () => {
  it("maps GM catalog models without treating them as OpenRouter slugs", () => {
    const model = gmModelToLLMModel({
      id: "gm/moonshotai/Kimi-K2.6-TEE",
      canonicalSlug: "moonshotai/Kimi-K2.6-TEE",
      name: "Kimi K2.6",
      pricing: {},
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
      supportedParameters: ["tools"],
    })

    expect(model.name).toBe("gm/moonshotai/Kimi-K2.6-TEE")
    expect(model.openrouterName).toBeUndefined()
    expect(model.provider).toBe("gm")
    expect(model.characterClass).toBe("gm")
    expect(model.supportsTools).toBe(true)
    expect(model.zeroDataRetentionSupported).toBe(true)
  })

  it("recognizes GM-prefixed model ids", () => {
    expect(isGMModelId("gm/gpt-5.4-nano")).toBe(true)
    expect(isGMModelId("openai/gpt-5.4-nano")).toBe(false)
  })
})
