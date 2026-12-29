import { createRoot } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import { LLMModel } from "@/api/services"
import {
  promptKeepingNote,
  useModelDataPolicyWarning,
} from "./useModelDataPolicyWarning"

const confirm = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: confirm }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useModelCuration", () => ({
  useAcknowledgements: () => ({ answered: () => false, save: vi.fn() }),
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

describe("useModelDataPolicyWarning", () => {
  // Model selection is a click handler, which has no reactive owner. The
  // question's content must not be built there:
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
    expect(confirm.mock.calls[0]![0].content).toBeTypeOf("string")
  })

  // Asked exactly where the app says "May keep prompts".
  it.each<[string, Partial<LLMModel>, boolean]>([
    ["no zero retention", { zeroDataRetentionSupported: false }, true],
    [
      "no zero retention, provider picked by prefix",
      {
        name: "gm/foo" as LLMModel["name"],
        openrouterName: undefined,
        catalogProvider: "gm",
        zeroDataRetentionSupported: false,
      },
      true,
    ],
    ["zero retention", { zeroDataRetentionSupported: true }, false],
    ["not known", {}, false],
    ["a TEE model", { zeroDataRetentionSupported: false, tee: true }, false],
  ])("%s", (_name, fields, asks) => {
    confirm.mockClear()
    const onConfirm = vi.fn()
    createRoot((dispose) => {
      useModelDataPolicyWarning().maybeWarnBeforeModelSelect(
        { ...baseModel, ...fields },
        onConfirm
      )
      dispose()
    })
    expect(confirm).toHaveBeenCalledTimes(asks ? 1 : 0)
    expect(onConfirm).toHaveBeenCalledTimes(asks ? 0 : 1)
  })
})

describe("promptKeepingNote", () => {
  it("rules out training only for models Ditto routes itself", () => {
    expect(promptKeepingNote(baseModel)).toContain("not to train on them")
    const prefixed = {
      ...baseModel,
      name: "chutes/foo" as LLMModel["name"],
      openrouterName: "chutes/foo",
    }
    expect(promptKeepingNote(prefixed)).toContain("under its own terms")
    expect(promptKeepingNote(prefixed)).not.toContain("train")
  })
})
