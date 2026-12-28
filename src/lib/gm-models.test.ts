import { describe, expect, it } from "vitest"
import { gmModelToLLMModel, isGMModelId } from "@/lib/gm-models"

describe("GM model helpers", () => {
  it("calls a model confidential from what the server says about its TEE, never from retention", () => {
    const base = {
      id: "gm/zai/GLM-5.3-Flash-TEE",
      canonicalSlug: "zai/GLM-5.3-Flash-TEE",
      name: "GLM 5.3 Flash",
      pricing: {},
      free: false,
      recommended: false,
      supportedParameters: ["tools"],
    }
    // The server says so.
    expect(
      gmModelToLLMModel({
        ...base,
        zeroDataRetentionSupported: false,
        tee: true,
      }).modelFlavor
    ).toBe("Confidential")
    // Not a word about it: fall back to the name (an older server).
    expect(
      gmModelToLLMModel({ ...base, zeroDataRetentionSupported: undefined })
        .modelFlavor
    ).toBe("Confidential")
    // The server says no, even though the name says yes.
    expect(
      gmModelToLLMModel({
        ...base,
        zeroDataRetentionSupported: true,
        tee: false,
      }).modelFlavor
    ).toBe("Frontier")
  })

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
      inputModalities: ["text", "file"],
    })

    expect(model.name).toBe("gm/moonshotai/Kimi-K2.6-TEE")
    expect(model.openrouterName).toBeUndefined()
    expect(model.provider).toBe("gm")
    expect(model.displayName).toBe("Kimi K2.6")
    expect(model.modelFamilyDisplayName).toBe("Kimi K2.6")
    expect(model.characterClass).toBe("gm")
    expect(model.supportsTools).toBe(true)
    expect(model.attachableFileCount).toBe(5)
    expect(model.zeroDataRetentionSupported).toBe(true)
    expect(model.hasCatalogPricing).toBe(false)
  })

  it("does not group the full GM catalog under one GM family", () => {
    const model = gmModelToLLMModel({
      id: "gm/openai/gpt-5.4",
      canonicalSlug: "openai/gpt-5.4",
      name: "OpenAI: GPT 5.4",
      pricing: {},
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
      supportedParameters: ["tools"],
    })

    expect(model.displayName).toBe("GPT 5.4")
    expect(model.modelFamilyDisplayName).toBe("GPT 5.4")
  })

  it("preserves GM catalog pricing metadata", () => {
    const model = gmModelToLLMModel({
      id: "gm/openai/gpt-5.4",
      canonicalSlug: "openai/gpt-5.4",
      name: "OpenAI: GPT 5.4",
      pricing: {
        prompt: "0.0000025",
        completion: "0.000015",
      },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
      supportedParameters: ["tools"],
    })

    expect(model.hasCatalogPricing).toBe(true)
    expect(model.costPerMillionInputTokens).toBe(2.5)
    expect(model.costPerMillionOutputTokens).toBe(15)
  })

  it("recognizes GM-prefixed model ids", () => {
    expect(isGMModelId("gm/gpt-5.4-nano")).toBe(true)
    expect(isGMModelId("openai/gpt-5.4-nano")).toBe(false)
  })
})
