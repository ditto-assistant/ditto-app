import { describe, expect, it } from "vitest"
import {
  areModelPoliciesEqual,
  cheapestQuote,
  DEFAULT_MODEL_POLICY,
  ModelPolicySchema,
  normalizeModelPolicy,
} from "./modelPolicy"

describe("normalizeModelPolicy", () => {
  it("fills defaults for a partial policy", () => {
    expect(normalizeModelPolicy({ model: "openai/gpt-5.5" })).toEqual({
      ...DEFAULT_MODEL_POLICY,
      model: "openai/gpt-5.5",
    })
  })

  it("dedupes the panel, drops the synthesizer and caps at five", () => {
    const next = normalizeModelPolicy({
      mode: "fusion",
      model: "a",
      fusionModels: ["b", "a", "b", "c", "d", "e", "f", "g"],
    })
    expect(next.fusionModels).toEqual(["b", "c", "d", "e", "f"])
  })

  it("clears keyProviders when every key is allowed", () => {
    expect(
      normalizeModelPolicy({ model: "a", keyMode: "all", keyProviders: ["x"] })
        .keyProviders
    ).toEqual([])
    expect(
      normalizeModelPolicy({
        model: "a",
        keyMode: "custom",
        keyProviders: ["x", "x", ""],
      }).keyProviders
    ).toEqual(["x"])
  })

  it("falls back to sane enum values", () => {
    const next = normalizeModelPolicy({
      model: "a",
      routingMode: "turbo" as never,
      reasoningEffort: "ultra" as never,
      mode: "triple" as never,
    })
    expect(next.routingMode).toBe("balanced")
    expect(next.reasoningEffort).toBe(DEFAULT_MODEL_POLICY.reasoningEffort)
    expect(next.mode).toBe("single")
  })
})

describe("ModelPolicySchema", () => {
  it("applies defaults to a minimal backend payload", () => {
    expect(ModelPolicySchema.parse({ model: "openai/gpt-5.5" })).toEqual({
      ...DEFAULT_MODEL_POLICY,
      model: "openai/gpt-5.5",
    })
  })
})

describe("areModelPoliciesEqual", () => {
  it("compares every field including array order", () => {
    const a = normalizeModelPolicy({ model: "a", fusionModels: ["b", "c"] })
    expect(areModelPoliciesEqual(a, { ...a })).toBe(true)
    expect(areModelPoliciesEqual(a, { ...a, fusionModels: ["c", "b"] })).toBe(
      false
    )
    expect(areModelPoliciesEqual(a, { ...a, routingMode: "fast" })).toBe(false)
  })
})

describe("cheapestQuote", () => {
  it("ignores unpriced quotes and picks the lowest total", () => {
    const quote = (provider: string, input: number | null, output = 1) => ({
      provider,
      providerModel: "",
      inputPerMillion: input,
      outputPerMillion: output,
      unpriced: input === null,
      byok: false,
      platform: true,
    })
    expect(
      cheapestQuote([quote("a", 3), quote("b", null), quote("c", 1)])?.provider
    ).toBe("c")
    expect(cheapestQuote([quote("b", null)])).toBeUndefined()
    expect(cheapestQuote(undefined)).toBeUndefined()
  })
})
