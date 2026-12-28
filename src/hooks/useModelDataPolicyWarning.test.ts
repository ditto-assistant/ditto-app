import { createRoot } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import { LLMModel } from "@/api/services"
import {
  dataPolicyWarningDetail,
  shouldWarnForModelDataPolicy,
  useModelDataPolicyWarning,
} from "./useModelDataPolicyWarning"

const confirm = vi.hoisted(() => vi.fn())
const save = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: confirm }),
}))
const acknowledged = vi.hoisted(() => ({
  isLoading: false,
  isPending: false,
  data: { acknowledgements: [] as { acknowledgementKey: string }[] },
}))
vi.mock("@/hooks/useModelCuration", () => ({
  useUserAcknowledgements: () => acknowledged,
  useSaveUserAcknowledgement: () => ({ mutate: save }),
}))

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
}

describe("shouldWarnForModelDataPolicy", () => {
  it("warns for OpenRouter models that are not marked ZDR", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        zeroDataRetentionSupported: false,
      })
    ).toBe(true)
  })

  it("does not warn for OpenRouter models with unavailable data-policy metadata", () => {
    expect(shouldWarnForModelDataPolicy(baseModel)).toBe(false)
  })

  it("does not warn for OpenRouter models marked ZDR", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        zeroDataRetentionSupported: true,
      })
    ).toBe(false)
  })

  it("does not warn for first-party models without OpenRouter routing", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        openrouterName: "",
        characterClass: "genius",
      })
    ).toBe(false)
  })

  it("does not warn for direct provider models without ZDR metadata", () => {
    expect(
      shouldWarnForModelDataPolicy({
        ...baseModel,
        openrouterName: undefined,
        characterClass: "anthropic",
        catalogProvider: "anthropic",
        zeroDataRetentionSupported: undefined,
      })
    ).toBe(false)
  })
})

describe("useModelDataPolicyWarning", () => {
  // Model selection is a click handler, which has no reactive owner. The
  // warning's content (an icon, a checkbox handler) must not be built there:
  // production Solid throws where dev Solid only warns (DITTO-1936).
  it("asks before selecting from an ownerless click", () => {
    let dispose!: () => void
    const warning = createRoot((cleanup) => {
      dispose = cleanup
      return useModelDataPolicyWarning()
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const onConfirm = vi.fn()
    warning.maybeWarnBeforeModelSelect(
      { ...baseModel, zeroDataRetentionSupported: false },
      onConfirm
    )
    const ownerless = warn.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("NO_OWNER"))
    )
    warn.mockRestore()
    dispose()
    expect(ownerless).toEqual([])
    expect(onConfirm).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledOnce()
    expect(confirm.mock.calls[0]![0].content).toBeTypeOf("function")
    expect(save).not.toHaveBeenCalled()

    // Choosing the model is remembered, so it isn't asked again.
    confirm.mock.calls[0]![0].onConfirm()
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        acknowledgementKey: "model-data-policy:openai/gpt-oss-120b",
      })
    )
  })
})

describe("when the question is asked", () => {
  const pick = (model: LLMModel) => {
    confirm.mockClear()
    save.mockClear()
    const onConfirm = vi.fn()
    createRoot((dispose) => {
      useModelDataPolicyWarning().maybeWarnBeforeModelSelect(model, onConfirm)
      dispose()
    })
    return onConfirm
  }
  const unlabelled = { ...baseModel, zeroDataRetentionSupported: false }

  it("remembers nothing when it is cancelled or closed", () => {
    const onConfirm = pick(unlabelled)
    expect(confirm.mock.calls[0]![0].onCancel).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it("doesn't ask when the label isn't known", () => {
    const onConfirm = pick({
      ...baseModel,
      zeroDataRetentionSupported: undefined,
    })
    expect(confirm).not.toHaveBeenCalled()
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it("doesn't ask again, also for an answer from the old tick box", () => {
    acknowledged.data.acknowledgements = [
      { acknowledgementKey: "model-data-policy:openai/gpt-oss-120b" },
    ]
    const onConfirm = pick(unlabelled)
    acknowledged.data.acknowledgements = []
    expect(confirm).not.toHaveBeenCalled()
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it("picks the model without asking while the answers are loading", () => {
    acknowledged.isPending = true
    const onConfirm = pick(unlabelled)
    acknowledged.isPending = false
    expect(confirm).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(onConfirm).toHaveBeenCalledOnce()
  })
})

// DITTO-2772: the no-training assurance is only for models Ditto routes
// itself; a prefix-picked provider keeps the original caution.
describe("dataPolicyWarningDetail", () => {
  it("promises no training only for Ditto-routed models", () => {
    expect(dataPolicyWarningDetail(baseModel)).toContain(
      "don't train on your prompts"
    )
    expect(dataPolicyWarningDetail(baseModel)).toContain(
      "your organization's OpenRouter key"
    )
    const prefixed = {
      ...baseModel,
      name: "chutes/foo" as LLMModel["name"],
      openrouterName: "chutes/foo",
      catalogProvider: undefined,
    }
    expect(dataPolicyWarningDetail(prefixed)).toContain(
      "may retain prompts, review them, or use them for model training"
    )
    expect(dataPolicyWarningDetail(prefixed)).not.toContain(
      "don't train on your prompts"
    )
  })
})
