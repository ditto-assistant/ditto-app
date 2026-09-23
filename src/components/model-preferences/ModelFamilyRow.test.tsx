import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { groupIntoFamilies } from "@/lib/model-families"
import { getBestAccessibleFlavor, ModelFamilyRow } from "./ModelFamilyRow"

function model(
  displayName: string,
  inputCost: number,
  outputCost: number
): LLMModel {
  const name = displayName.toLowerCase().replaceAll(" ", "-")
  return {
    name,
    openrouterName: `openai/${name}`,
    displayName,
    description: "Test model",
    version: "OpenRouter",
    provider: "openai",
    modelFamily: "openai",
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
    costPerMillionInputTokens: inputCost,
    costPerMillionOutputTokens: outputCost,
    maxReasoningLevel: 3,
  }
}

describe("ModelFamilyRow", () => {
  afterEach(cleanup)

  it("marks keyboard-highlighted rows independently of selected rows", () => {
    const family = groupIntoFamilies([model("GPT-5.6 Luna", 1, 6)])[0]
    const { container } = render(() => (
      <ModelFamilyRow
        family={family}
        keyboardHighlighted
        currentModelName={undefined}
        recommendedModelName={undefined}
        userTier={0}
        isModelAccessible={() => true}
        isPending={false}
        pendingModel={undefined}
        justSelected={null}
        fusionEnabled={false}
        isInFusion={() => false}
        reasoningEffort=""
        isStarred={() => false}
        onToggleStar={() => undefined}
        onReasoningChange={() => undefined}
        onSelectPill={() => undefined}
        onSelectDefault={() => undefined}
        onLongPress={() => undefined}
      />
    ))

    expect(container.firstElementChild).toHaveAttribute(
      "data-keyboard-highlighted",
      "true"
    )
    expect(container.firstElementChild).not.toHaveAttribute("data-selected")
    expect(
      screen.getByRole("button", { name: "Select GPT-5.6 Luna" })
    ).toHaveAttribute("aria-pressed", "false")
  })

  it("renders price-sorted base variants and maps them through Pro mode", () => {
    const family = groupIntoFamilies([
      model("GPT-5.6 Sol", 3, 18),
      model("GPT-5.6 Sol Pro", 6, 36),
      model("GPT-5.6 Terra", 2, 12),
      model("GPT-5.6 Terra Pro", 4, 24),
      model("GPT-5.6 Luna", 1, 6),
      model("GPT-5.6 Luna Pro", 2, 12),
    ])[0]
    const onSelectPill = vi.fn()

    expect(getBestAccessibleFlavor(family, 0, () => true).displayName).toBe(
      "GPT-5.6 Sol"
    )

    render(() => (
      <ModelFamilyRow
        family={family}
        currentModelName="gpt-5.6-luna-pro"
        recommendedModelName={undefined}
        userTier={0}
        isModelAccessible={() => true}
        isPending={false}
        pendingModel={undefined}
        justSelected={null}
        fusionEnabled={false}
        isInFusion={() => false}
        reasoningEffort="medium"
        isStarred={() => false}
        onToggleStar={() => undefined}
        onReasoningChange={() => undefined}
        onSelectPill={onSelectPill}
        onSelectDefault={() => undefined}
        onLongPress={() => undefined}
      />
    ))

    expect(
      screen.getAllByRole("radio").map((radio) => radio.textContent)
    ).toEqual(["Luna", "Terra", "Sol"])
    expect(
      screen.getByRole("switch", { name: "Use GPT-5.6 Pro variants" })
    ).toHaveAttribute("aria-checked", "true")
    expect(
      screen.getAllByRole("button", { name: "What is reasoning effort?" })
    ).toHaveLength(1)
    expect(document.querySelector("button button")).toBeNull()

    fireEvent.click(screen.getByRole("radio", { name: "GPT-5.6 Terra Pro" }))
    expect(onSelectPill).toHaveBeenLastCalledWith("gpt-5.6-terra-pro")

    fireEvent.click(
      screen.getByRole("switch", { name: "Use GPT-5.6 Pro variants" })
    )
    expect(onSelectPill).toHaveBeenLastCalledWith("gpt-5.6-luna")
  })
})
