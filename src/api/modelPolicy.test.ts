import { describe, expect, it } from "vitest"
import {
  areModelPoliciesEqual,
  cheapestQuote,
  DEFAULT_MODEL_POLICY,
  ModelPolicySchema,
  normalizeModelPolicy,
} from "./modelPolicy"

describe("model policy", () => {
  it("fills defaults and normalizes fusion and key selections", () => {
    expect(normalizeModelPolicy({ model: "openai/gpt-6-luna" })).toEqual({
      ...DEFAULT_MODEL_POLICY,
      model: "openai/gpt-6-luna",
    })
    expect(
      normalizeModelPolicy({
        mode: "fusion",
        model: "a",
        fusionModels: ["b", "a", "b", "c", "d", "e", "f", "g"],
        keyMode: "custom",
        keyProviders: ["openai", "openai", ""],
      })
    ).toMatchObject({
      fusionModels: ["b", "c", "d", "e", "f"],
      keyProviders: ["openai"],
    })
  })

  it("falls back from unknown enum values", () => {
    expect(
      normalizeModelPolicy({
        model: "a",
        routingMode: "turbo" as never,
        reasoningEffort: "ultra" as never,
        mode: "triple" as never,
      })
    ).toMatchObject({ mode: "single", routingMode: "balanced" })
  })

  it("parses a minimal backend payload and compares every field", () => {
    const parsed = ModelPolicySchema.parse({ model: "a" })
    expect(parsed).toEqual({ ...DEFAULT_MODEL_POLICY, model: "a" })
    expect(areModelPoliciesEqual(parsed, { ...parsed })).toBe(true)
    expect(
      areModelPoliciesEqual(parsed, { ...parsed, routingMode: "fast" })
    ).toBe(false)
  })

  it("ignores unpriced quotes when finding the cheapest route", () => {
    const quote = (provider: string, input: number | null) => ({
      provider,
      providerModel: "",
      inputPerMillion: input,
      outputPerMillion: 1,
      unpriced: input === null,
      byok: false,
      platform: true,
    })
    expect(
      cheapestQuote([quote("a", 3), quote("b", null), quote("c", 1)])?.provider
    ).toBe("c")
  })
})
