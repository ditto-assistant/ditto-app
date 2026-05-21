import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LLMModel } from "@/api/services"
import { ModelDetails } from "./ModelDetails"

const baseModel: LLMModel = {
  name: "openai/gpt-oss-120b" as LLMModel["name"],
  openrouterName: "openai/gpt-oss-120b",
  displayName: "OpenAI: gpt-oss-120b",
  description: "open-weight model",
  version: "OpenRouter",
  provider: "openai",
  modelFamily: "openai",
  modelFamilyDisplayName: "OpenAI",
  modelFlavor: "OpenRouter",
  speedLevel: 3,
  intelligenceLevel: 3,
  creativityLevel: 3,
  staminaLevel: 3,
  characterClass: "openrouter",
  personality: "Flexible",
  specialAbility: "Uses your OpenRouter key",
  strengths: "Routes through OpenRouter with tool support",
  weaknesses: "Availability and limits depend on OpenRouter",
  avatarStyle: "default",
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 0,
  minimumTier: 0,
  maxReasoningLevel: 0,
  costPerMillionInputTokens: 0.039,
  costPerMillionOutputTokens: 0.18,
  zeroDataRetentionSupported: false,
  releaseTimestamp: 1_800_000_000,
}

describe("ModelDetails", () => {
  beforeEach(() => {
    document.body.innerHTML = ""
    window.scrollTo = vi.fn()
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ""
  })

  it("shows data-policy metadata for OpenRouter LLM models", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    render(
      () => (
        <ModelDetails
          model={baseModel}
          isOpen={true}
          onClose={() => undefined}
        />
      ),
      { container: appRoot }
    )

    await Promise.resolve()

    expect(screen.getByText("Data Policy")).toBeInTheDocument()
    expect(
      screen.getByText("Provider may retain or train on prompts")
    ).toBeInTheDocument()
    expect(screen.getByText("OpenRouter ID")).toBeInTheDocument()
    expect(screen.getByText("openai/gpt-oss-120b")).toBeInTheDocument()
    expect(screen.getByText("Release Date")).toBeInTheDocument()
    expect(screen.getByText("Jan 15, 2027")).toBeInTheDocument()
  })
})
