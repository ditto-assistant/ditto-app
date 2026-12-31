import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import { ImageModel, LLMModel } from "@/api/services"
import { AUTO_LEVELS, autoModelDetails, autoModelId } from "@/lib/autoModel"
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
    flush()

    await Promise.resolve()

    expect(screen.getByText("Data policy")).toBeInTheDocument()
    expect(screen.getByText("May keep prompts")).toBeInTheDocument()
    expect(screen.getByText("Model ID")).toBeInTheDocument()
    expect(screen.getByText("openai/gpt-oss-120b")).toBeInTheDocument()
    expect(screen.getByText("Release date")).toBeInTheDocument()
    expect(screen.getByText("Jan 15, 2027")).toBeInTheDocument()
  })

  it("says nothing about data while Fusion is on", () => {
    render(() => (
      <ModelDetails
        model={{ ...baseModel, zeroDataRetentionSupported: true }}
        isOpen
        fusionEnabled
        onClose={() => undefined}
      />
    ))
    flush()
    expect(screen.getByText("Model ID")).toBeInTheDocument()
    expect(screen.queryByText("Data policy")).toBeNull()
    expect(screen.queryByText(/retention/i)).toBeNull()
  })

  it("shows model facts without generated character traits or ratings", async () => {
    renderDetails({
      ...baseModel,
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
    expect(screen.getByText("Pricing details")).toBeVisible()
    expect(screen.getByText("$0.039/M tokens")).toBeVisible()
    expect(screen.getByText("$0.180/M tokens")).toBeVisible()
    expect(screen.getByText("Jan 15, 2027")).toBeVisible()
    expect(screen.getByText(baseModel.name)).toBeVisible()
    for (const label of [
      "Stats",
      "Class",
      "Personality",
      "Special Ability",
      "Strengths",
      "Weaknesses",
      baseModel.personality,
      baseModel.specialAbility,
      baseModel.strengths,
      baseModel.weaknesses,
    ]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
  })

  it("retains the full provider description", async () => {
    const description =
      "A provider description with detailed capabilities. ".repeat(6) +
      "The final limitation remains visible."
    renderDetails({ ...baseModel, description })
    await Promise.resolve()
    expect(screen.getByText(description.trim())).toBeVisible()
  })

  it("uses supplied modalities including video without adding unsupported input", async () => {
    renderDetails({
      ...baseModel,
      inputModalities: ["text", "video"],
      attachableImageCount: 3,
    })
    await Promise.resolve()

    expect(screen.getByText("Input").nextElementSibling).toHaveTextContent(
      /^Text, Video$/
    )
  })

  it("shows known zero pricing and does not infer free pricing from absent catalog prices", async () => {
    const [model, setModel] = createSignal<LLMModel>({
      ...baseModel,
      hasCatalogPricing: true,
      costPerMillionInputTokens: 0,
      costPerMillionOutputTokens: 0,
    })
    render(() => (
      <ModelDetails model={model()} isOpen onClose={() => undefined} />
    ))
    flush()
    await Promise.resolve()
    expect(screen.getAllByText("$0.000/M tokens")).toHaveLength(2)
    setModel({ ...model(), hasCatalogPricing: false })
    flush()
    expect(screen.queryByText("Pricing details")).not.toBeInTheDocument()
    setModel({ ...model(), hasCatalogPricing: undefined })
    flush()
    expect(screen.queryByText("Pricing details")).not.toBeInTheDocument()
  })

  it.each(["Escape", "Close"])(
    "closes with %s, preserves the containing route, and returns focus to the details trigger",
    async (method) => {
      const appRoot = document.createElement("div")
      appRoot.id = "root"
      document.body.appendChild(appRoot)
      const modalRoot = document.createElement("div")
      modalRoot.id = "modal-root"
      document.body.appendChild(modalRoot)
      const routeEscape = vi.fn()
      window.addEventListener("keydown", routeEscape)
      try {
        const onClose = vi.fn()
        render(
          () => {
            const [open, setOpen] = createSignal(false)
            let trigger: HTMLButtonElement | undefined
            return (
              <>
                <button
                  ref={(element) => {
                    trigger = element
                  }}
                  onClick={() => setOpen(true)}
                >
                  View model details
                </button>
                <ModelDetails
                  model={baseModel}
                  isOpen={open()}
                  returnFocusTo={trigger}
                  onClose={() => {
                    onClose()
                    setOpen(false)
                    flush()
                  }}
                />
              </>
            )
          },
          { container: appRoot }
        )
        flush()
        const trigger = screen.getByRole("button", {
          name: "View model details",
        })
        vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
          width: 100,
          height: 40,
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 100,
          bottom: 40,
          toJSON: () => ({}),
        })
        trigger.focus()
        fireEvent.click(trigger)
        flush()
        await screen.findByRole("dialog")
        if (method === "Escape") {
          fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
          flush()
        } else {
          fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
          flush()
        }
        await waitFor(() =>
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
        )
        await waitFor(() => expect(trigger).toHaveFocus())
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(routeEscape).not.toHaveBeenCalled()
        expect(appRoot).not.toHaveAttribute("aria-hidden")
      } finally {
        window.removeEventListener("keydown", routeEscape)
      }
    }
  )

  it("does not invent a context window or a privacy guarantee when metadata is absent", async () => {
    renderDetails({
      ...baseModel,
      name: "chutes/some-model" as LLMModel["name"],
      openrouterName: "chutes/some-model",
      catalogProvider: "chutes",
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

  const ownKey =
    /your organization.s provider key, that account.s privacy settings apply to the answer/
  const otherFeatures =
    "Other features, such as safety checks, search, and building memories, may use other providers."
  const training = /train/

  it("limits the zero retention promise to where it holds", async () => {
    renderDetails({ ...baseModel, zeroDataRetentionSupported: true })
    await Promise.resolve()
    expect(screen.getByText("Zero data retention")).toBeVisible()
    expect(
      screen.getByText(/^In chats and workflows, .* Ditto Code may also use/)
    ).toBeVisible()
    // Each in its own paragraph: the second holds without an own key, too.
    expect(screen.getByText(ownKey)).toBeVisible()
    expect(screen.getByText(otherFeatures)).toBeVisible()
  })

  it.each(AUTO_LEVELS.map(autoModelId))(
    "describes %s, not the model its details come from",
    async (id) => {
      renderDetails(
        autoModelDetails(
          id,
          {
            ...baseModel,
            provider: "anthropic",
            zeroDataRetentionSupported: true,
          },
          "Auto"
        )
      )
      await Promise.resolve()
      expect(screen.getByText("May keep prompts")).toBeVisible()
      expect(
        screen.getByText(
          "Auto picks a model for each message. Some of the companies that run these models may keep your prompts under their own terms."
        )
      ).toBeVisible()
      expect(
        screen.getByText("Ditto picks the model for each message")
      ).toBeVisible()
      expect(screen.getByText(otherFeatures)).toBeVisible()
      for (const wrong of [
        /Zero data retention/,
        /The company that runs this model/,
        "anthropic",
        "Open-weight model",
        "Pricing details",
        "Release date",
      ]) {
        expect(screen.queryByText(wrong)).toBeNull()
      }
    }
  )

  // The browser can still hold what an earlier version saved for Auto.
  it.each(AUTO_LEVELS.map(autoModelId))(
    "shows saved, older details of %s without its base model's facts",
    async (id) => {
      renderDetails({
        ...baseModel,
        name: id,
        displayName: "Auto",
        openrouterName: "anthropic/claude-haiku-5.5",
        zeroDataRetentionSupported: true,
        hasCatalogPricing: true,
        releaseTimestamp: 1_800_000_000,
      })
      await Promise.resolve()
      expect(screen.getByText("May keep prompts")).toBeVisible()
      expect(screen.getByText(/^Auto picks a model/)).toBeVisible()
      for (const wrong of [
        "Zero data retention",
        "Pricing details",
        "OpenRouter ID",
        "Release date",
      ]) {
        expect(screen.queryByText(wrong)).toBeNull()
      }
    }
  )

  it.each(["openrouter", "openai", "gm"] as const)(
    "says what the question says about a %s model that may keep prompts",
    async (catalogProvider) => {
      renderDetails({ ...baseModel, catalogProvider })
      await Promise.resolve()
      expect(screen.getByText("May keep prompts")).toBeVisible()
      expect(
        screen.getByText(/may keep your prompts under its own terms\./)
      ).toBeVisible()
      expect(screen.getByText(ownKey)).toBeVisible()
      expect(screen.queryByText(training)).toBeNull()
    }
  )

  // The server leaves the label out when the person's own key answers.
  it("promises nothing when retention is unknown", async () => {
    renderDetails({ ...baseModel, zeroDataRetentionSupported: undefined })
    await Promise.resolve()
    expect(screen.getByText("Data policy unavailable")).toBeVisible()
    expect(screen.getByText(ownKey)).toBeVisible()
    expect(screen.queryByText(training)).toBeNull()
    expect(screen.queryByText(/may keep/)).toBeNull()
  })

  it.each(
    (["gm", "openrouter"] as const).flatMap((id) =>
      ([true, false, undefined] as const).map((flag) => [id, flag] as const)
    )
  )(
    "states only what the provider says about a %s TEE model (retention %s)",
    async (catalogProvider, zeroDataRetentionSupported) => {
      renderDetails({
        ...baseModel,
        name: `${catalogProvider}/some-model` as LLMModel["name"],
        openrouterName: undefined,
        catalogProvider,
        tee: true,
        zeroDataRetentionSupported,
      })
      await Promise.resolve()
      const headline = screen.getByText(
        "Runs in a Trusted Execution Environment"
      )
      expect(headline).toBeVisible()
      expect(
        headline.parentElement!.querySelector(".text-muted-foreground")
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          "This is what the provider states. Ditto doesn't check it itself, and can't confirm whether prompts are kept."
        )
      ).toBeVisible()
      expect(
        screen.queryByText(
          /train on|Zero data retention|privacy settings apply to the answer/
        )
      ).not.toBeInTheDocument()
    }
  )

  it("keeps image size, orientation and actual image pricing", async () => {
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
    expect(screen.queryByText("Artist")).not.toBeInTheDocument()
    expect(screen.queryByText("Data policy")).not.toBeInTheDocument()
    expect(screen.queryByText("Context window")).not.toBeInTheDocument()
  })
})
