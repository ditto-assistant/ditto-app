import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/schemas/model"
import {
  AUTO_LEVELS,
  autoLevelOf,
  autoModelDetails,
  autoModelId,
  isAutoModel,
} from "./autoModel"

describe("auto model ids", () => {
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
    name: "openai/gpt-6-luna",
    openrouterName: "openai/gpt-6-luna",
    displayName: "GPT-6 Luna",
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
