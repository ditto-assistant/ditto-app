import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { ModelPicker } from "./ModelPicker"

const LONG_MODEL_ID = "deepseek/deepseek-v4-flash-0731"
const LONG_DISPLAY_NAME = "DeepSeek V4 Flash (0731 preview build)"

function model(name: string, displayName: string): LLMModel {
  return {
    name,
    openrouterName: name,
    displayName,
    description: "Test model",
    version: "OpenRouter",
    provider: "deepseek",
    modelFamily: "deepseek",
    modelFamilyDisplayName: displayName,
    modelFlavor: "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "Test",
    specialAbility: "Test",
    strengths: "Test",
    weaknesses: "Test",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    supportsTools: true,
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: 0,
    attachableFileCount: 0,
    attachableAudioFiles: 0,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 2,
    maxReasoningLevel: 3,
  } as LLMModel
}

const MODELS = [
  model(LONG_MODEL_ID, LONG_DISPLAY_NAME),
  model("deepseek/deepseek-v4-flash-0730", "DeepSeek V4 Flash (0730 build)"),
]

vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({
    allModels: () => MODELS,
    isError: () => false,
    isLoading: () => false,
    refetch: vi.fn(),
  }),
}))

describe("ModelPicker (issue #2167)", () => {
  afterEach(cleanup)

  it("does not clip the model id of a picker row", () => {
    render(() => <ModelPicker value="" onSelect={() => {}} />)

    const id = screen.getByText(LONG_MODEL_ID)
    expect(id.className).not.toContain("truncate")
    expect(id.className).toContain("break-all")
    // Hover affordance so the full id is readable even in a narrow column.
    expect(id.getAttribute("title")).toBe(LONG_MODEL_ID)
  })

  it("does not clip the display name of a picker row", () => {
    render(() => <ModelPicker value="" onSelect={() => {}} />)

    const name = screen.getByText(LONG_DISPLAY_NAME)
    expect(name.className).not.toContain("truncate")
    expect(name.className).toContain("break-words")
    expect(name.getAttribute("title")).toBe(LONG_DISPLAY_NAME)
  })

  it("does not clip the selected-model summary", () => {
    render(() => <ModelPicker value={LONG_MODEL_ID} onSelect={() => {}} />)

    // The summary box and the selected row both render the id.
    const summary = screen
      .getAllByText(LONG_MODEL_ID)
      .find((el) => el.className.includes("text-sm"))
    expect(summary).toBeTruthy()
    expect(summary!.className).not.toContain("truncate")
    expect(summary!.className).toContain("break-all")
    expect(summary!.getAttribute("title")).toBe(LONG_MODEL_ID)
  })

  it("keeps both version variants distinguishable in the list", () => {
    render(() => <ModelPicker value="" onSelect={() => {}} />)

    expect(screen.getByText("deepseek/deepseek-v4-flash-0731")).toBeTruthy()
    expect(screen.getByText("deepseek/deepseek-v4-flash-0730")).toBeTruthy()
  })
})
