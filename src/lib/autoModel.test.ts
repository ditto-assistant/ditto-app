import type { TranslateFn } from "@/i18n"
import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/schemas/model"
import {
  AUTO_BASE_MODEL,
  AUTO_LEVELS,
  autoLevelOf,
  autoModelDetails,
  autoModelId,
  autoModelLabel,
  DEFAULT_AUTO_LEVEL,
  isAutoModel,
  modelRoutingSummary,
  stepAutoLevelOf,
} from "./autoModel"

describe("auto model ids", () => {
  it("uses Haiku 5.5 as the backend fast rung", () => {
    expect(AUTO_BASE_MODEL).toBe("anthropic/claude-haiku-5.5")
  })

  it("round-trips every level through its model id", () => {
    for (const level of AUTO_LEVELS) {
      expect(autoLevelOf(autoModelId(level))).toBe(level)
    }
    // The ids are a contract with the backend (pkg/services/automodel).
    expect(AUTO_LEVELS.map(autoModelId)).toEqual([
      "ditto/auto",
      "ditto/auto-balanced",
      "ditto/auto-thorough",
    ])
  })

  it("treats every other preference as a picked model", () => {
    for (const model of [
      undefined,
      "",
      "openai/gpt-6-luna",
      "ditto/automatic",
      "ditto/auto-",
      "auto",
    ]) {
      expect(isAutoModel(model)).toBe(false)
    }
    expect(isAutoModel("  DITTO/Auto-Balanced ")).toBe(true)
  })
})

describe("autoModelDetails", () => {
  const base = {
    name: "anthropic/claude-haiku-5.5",
    openrouterName: "anthropic/claude-haiku-5.5",
    displayName: "Claude Haiku 5.5",
    catalogLabel: "OpenRouter",
    attachableImageCount: 10,
    maxReasoningLevel: 3,
    reasoningEfforts: ["low", "medium", "high"],
  } as unknown as LLMModel

  it("keeps the base model's capabilities under Auto's identity", () => {
    const details = autoModelDetails("ditto/auto", base, "Auto")

    expect(details.name).toBe("ditto/auto")
    expect(details.displayName).toBe("Auto")
    expect(details.attachableImageCount).toBe(10)
    expect(details.catalogLabel).toBeUndefined()
    expect(details.openrouterName).toBeUndefined()
  })

  it("offers no thinking level, because Auto chooses it per message", () => {
    const details = autoModelDetails("ditto/auto-thorough", base, "Auto")

    expect(details.reasoningEfforts).toEqual([])
    expect(details.maxReasoningLevel).toBe(0)
  })
})

describe("what Auto doesn't take over from its base model", () => {
  it.each(AUTO_LEVELS.map(autoModelId))("%s", (id) => {
    const base = {
      name: AUTO_BASE_MODEL,
      zeroDataRetentionSupported: true,
      tee: true,
      hasCatalogPricing: true,
      costPerMillionInputTokens: 0.1,
      releaseTimestamp: 1_800_000_000,
    } as LLMModel
    expect(autoModelDetails(id, base, "Auto")).toMatchObject({
      zeroDataRetentionSupported: false,
      tee: undefined,
      hasCatalogPricing: false,
      releaseTimestamp: undefined,
    })
  })
})

describe("stepAutoLevelOf", () => {
  it("treats a step with no model chosen as Auto at the default balanced level", () => {
    expect(DEFAULT_AUTO_LEVEL).toBe("balanced")
    expect(stepAutoLevelOf("")).toBe("balanced")
    expect(stepAutoLevelOf(undefined)).toBe("balanced")
    expect(stepAutoLevelOf("  ")).toBe("balanced")
  })

  it("keeps a chosen Auto level and a picked model as they are", () => {
    expect(stepAutoLevelOf("ditto/auto")).toBe("quick")
    expect(stepAutoLevelOf("ditto/auto-thorough")).toBe("thorough")
    expect(stepAutoLevelOf("openai/gpt-6-luna")).toBeUndefined()
  })
})

describe("autoModelLabel", () => {
  it("names the level for an Auto id and nothing for a picked model", () => {
    expect(autoModelLabel("ditto/auto")).toBe("Auto · Quick")
    expect(autoModelLabel("ditto/auto-thorough")).toBe("Auto · Thorough")
    expect(autoModelLabel("openai/gpt-6-luna")).toBeUndefined()
    expect(autoModelLabel("")).toBeUndefined()
  })
})

// The provider-less translator: the English text with its variables filled in.
const t: TranslateFn = (message, params) =>
  Object.entries(params ?? {}).reduce(
    (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
    String(message)
  )

describe("modelRoutingSummary", () => {
  it("says which model Auto gave a workflow step, and why", () => {
    expect(
      modelRoutingSummary(
        { model: "a/strong", reason: "hard", tier: "strong" },
        t
      )
    ).toBe("Auto chose a/strong: a hard step, so a stronger model.")
    expect(modelRoutingSummary({ model: "a/fast", reason: "simple" }, t)).toBe(
      "Auto chose a/fast: a simple step, so the fastest model."
    )
    // A reason this build does not know still names the model.
    expect(modelRoutingSummary({ model: "a/fast", reason: "new" }, t)).toBe(
      "Auto chose a/fast."
    )
  })

  it("leaves a payload with no model to the raw view", () => {
    expect(modelRoutingSummary({ reason: "hard" }, t)).toBe("")
    expect(modelRoutingSummary(null, t)).toBe("")
    expect(modelRoutingSummary("x", t)).toBe("")
  })
})
