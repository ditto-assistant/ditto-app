import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ImageModel, LLMModel } from "@/api/services"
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

function renderDetails(model: LLMModel | ImageModel) {
  const appRoot = document.createElement("div")
  appRoot.id = "root"
  document.body.appendChild(appRoot)
  const modalRoot = document.createElement("div")
  modalRoot.id = "modal-root"
  document.body.appendChild(modalRoot)
  return render(
    () => (
      <ModelDetails model={model} isOpen={true} onClose={() => undefined} />
    ),
    { container: appRoot }
  )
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

  it("shows existing model information by default and keeps capabilities, privacy and pricing visible when collapsed", async () => {
    renderDetails({
      ...baseModel,
      characterClass: "Researcher",
      attachableImageCount: 3,
      attachableFileCount: 2,
      attachableAudioFiles: 1,
      contextLength: 128_000,
    })
    await Promise.resolve()

    expect(screen.getByText("Open-weight model")).toBeVisible()
    expect(screen.getByText("Input").nextElementSibling).toHaveTextContent(
      "Text, Images, Files, Audio"
    )
    expect(screen.getByText("128,000 tokens")).toBeVisible()
    expect(screen.getByText("Supported")).toBeVisible()
    expect(
      screen.getByText("Provider may retain or train on prompts")
    ).toBeVisible()
    const pricing = screen.getByText("Pricing Details")
    expect(pricing).toBeVisible()
    const summary = screen.getByText("Additional model information")
    expect(pricing.compareDocumentPosition(summary)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    const metadataLabels = [
      "Stats",
      "Class",
      "Personality",
      "Special Ability",
      "Version",
      "Release Date",
      "Strengths",
      "Weaknesses",
    ]
    for (const label of metadataLabels) {
      expect(screen.getByText(label)).toBeVisible()
    }
    expect(screen.getByText(baseModel.strengths)).toBeVisible()
    expect(screen.getByText(baseModel.weaknesses)).toBeVisible()
    expect(screen.getByText("Jan 15, 2027")).toBeVisible()

    fireEvent.click(summary)

    for (const label of metadataLabels) {
      expect(screen.getByText(label)).not.toBeVisible()
    }
    expect(pricing).toBeVisible()
    fireEvent.click(summary)
    for (const label of metadataLabels) {
      expect(screen.getByText(label)).toBeVisible()
    }
    expect(screen.getByText("Pricing Details")).toBe(pricing)
  })

  it("does not invent a context window or a privacy guarantee when metadata is absent", async () => {
    renderDetails({
      ...baseModel,
      zeroDataRetentionSupported: undefined,
      contextLength: undefined,
    })
    await Promise.resolve()

    expect(screen.getByText("Data policy unavailable")).toBeVisible()
    expect(screen.queryByText("Context window")).not.toBeInTheDocument()
    expect(screen.getByText("Input").nextElementSibling).toHaveTextContent(
      /^Text$/
    )
    expect(screen.queryByText("Stats")).not.toBeInTheDocument()
  })

  it("keeps image size, orientation and actual image pricing outside the disclosure", async () => {
    const imageModel: ImageModel = {
      name: baseModel.name,
      displayName: "Image model",
      description: "image generation",
      version: "1",
      provider: "openai",
      modelFamily: "images",
      modelFamilyDisplayName: "Images",
      modelFlavor: "Default",
      speedLevel: 3,
      intelligenceLevel: 3,
      creativityLevel: 3,
      staminaLevel: 3,
      characterClass: "Artist",
      personality: "Creative",
      specialAbility: "Image generation",
      strengths: "Illustration",
      weaknesses: "Complex text",
      avatarStyle: "default",
      minimumTier: 0,
      isDateTagged: false,
      imageSize: "1024 × 1024",
      imageOrientation: "Square",
      cost: 0.04,
    }
    renderDetails(imageModel)
    await Promise.resolve()

    expect(screen.getByText("1024 × 1024")).toBeVisible()
    expect(screen.getByText("Square")).toBeVisible()
    expect(screen.getByText("$0.040")).toBeVisible()
    expect(screen.getByText("Artist")).toBeVisible()
    expect(screen.queryByText("Data Policy")).not.toBeInTheDocument()
    expect(screen.queryByText("Context window")).not.toBeInTheDocument()
  })
})
