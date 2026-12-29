import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LLMModel } from "@/api/services"
import { useModelDataPolicyWarning } from "./useModelDataPolicyWarning"

const confirm = vi.hoisted(() =>
  vi.fn((_config: { content: unknown }) => Promise.resolve(false))
)
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: confirm }),
}))
vi.mock("@tanstack/solid-query", async (original) => {
  const query = await original<typeof import("@tanstack/solid-query")>()
  const client = new query.QueryClient()
  return { ...query, useQueryClient: () => client }
})
vi.mock("@/hooks/useKeyStorage", () => ({ useUserKeyStorage: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useModelCuration", () => ({
  useAcknowledgements: () => ({ answered: () => false, save: async () => {} }),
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

// Lets a question that was cancelled at once finish.
afterEach(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
})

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

describe("several taps", () => {
  it("has one question open or waiting at a time", async () => {
    confirm.mockClear()
    const answers: ((allowed: boolean) => void)[] = []
    confirm.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve))
    )
    const first = Promise.withResolvers<string>()
    const { dispose, tap } = createRoot((cleanup) => {
      const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
      const tapModel = (name: string) =>
        maybeWarnBeforeModelSelect(
          {
            ...baseModel,
            name: name as LLMModel["name"],
            openrouterName: name,
            zeroDataRetentionSupported: false,
          },
          () => first.resolve(name)
        )
      return { dispose: cleanup, tap: tapModel }
    })
    tap("vendor/a")
    tap("vendor/a")
    tap("vendor/b")
    expect(confirm).toHaveBeenCalledOnce()
    answers[0]!(true)
    expect(await first.promise).toBe("vendor/a")
    // Answered, so the next model can ask.
    tap("vendor/b")
    expect(confirm).toHaveBeenCalledTimes(2)
    dispose()
  })
})
