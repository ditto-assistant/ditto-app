import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { CodeComposerHarness } from "./CodeComposerHarness"
import { codeRuntime, setCodeRuntime } from "./codeModeState"

const mocks = vi.hoisted(() => ({
  multiHarness: true,
  dittoCodeHarness: "",
  dittoCodeModel: "",
  keys: [] as { provider: string; configured: boolean; enabled: boolean }[],
  models: [] as LLMModel[],
  requestSettings: vi.fn(),
  openProviderKeys: vi.fn(),
  ask: vi.fn(),
}))

vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({ maybeWarnBeforeModelSelect: mocks.ask }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.multiHarness,
}))
vi.mock("@/hooks/useDittoCodeSettings", () => ({
  useDittoCodeSettings: () => ({
    get harness() {
      return mocks.dittoCodeHarness
    },
    get model() {
      return mocks.dittoCodeModel
    },
    customInstructions: "",
  }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () => mocks.keys,
}))
vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => mocks.models,
    isLoadingPromptModels: () => false,
    hasNextPromptModels: () => false,
    isFetchingNextPromptModels: () => false,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: (...args: unknown[]) => mocks.requestSettings(...args),
}))
vi.mock("@/lib/providerKeys", () => ({
  openProviderKeys: (...args: unknown[]) => mocks.openProviderKeys(...args),
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

function makeModel(
  overrides: Partial<LLMModel> & { name: string; displayName: string }
): LLMModel {
  return {
    id: overrides.name,
    provider: "openrouter",
    catalogProvider: "openrouter",
    catalogLabel: "OpenRouter",
    supportsTools: true,
    isDisabled: false,
    recommended: false,
    costPerMillionInputTokens: 0,
    costPerMillionOutputTokens: 0,
    ...overrides,
  } as LLMModel
}

describe("CodeComposerHarness", () => {
  beforeEach(() => {
    localStorage.clear()
    setCodeRuntime("user-1", { harness: undefined, model: undefined })
    mocks.multiHarness = true
    mocks.dittoCodeHarness = ""
    mocks.dittoCodeModel = ""
    mocks.keys = [
      { provider: "openai", configured: true, enabled: true },
      { provider: "claude", configured: false, enabled: false },
    ]
    mocks.models = [
      makeModel({
        name: "anthropic/claude-opus-4.8",
        displayName: "Claude Opus 4.8",
        recommended: true,
      }),
      makeModel({
        name: "openai/gpt-5.5",
        displayName: "GPT-5.5",
        recommended: true,
      }),
      makeModel({
        name: "moonshotai/kimi-k2.7-code",
        displayName: "Kimi K2.7 Code",
      }),
    ]
    mocks.requestSettings.mockReset()
    mocks.openProviderKeys.mockReset()
    mocks.ask.mockReset()
    mocks.ask.mockImplementation((_model, onConfirm) => onConfirm())
  })

  it("asks before a model is used for the next task", async () => {
    mocks.dittoCodeModel = "openai/gpt-5.5"
    mocks.ask.mockImplementation(() => {})
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByTestId("code-harness-picker"))
    await fireEvent.click(screen.getByRole("option", { name: /Kimi/ }))
    expect(mocks.ask.mock.calls[0]![0].name).toBe("moonshotai/kimi-k2.7-code")
    expect(mocks.ask.mock.calls[0]![2]).toEqual({
      inUse: false,
      dittoKeyOnly: true,
    })
    // Not answered: nothing is chosen and the picker stays.
    expect(codeRuntime("user-1")).toEqual({})
    expect(screen.getByRole("option", { name: /Kimi/ })).toBeInTheDocument()
    mocks.ask.mock.calls[0]![1]()
    await waitFor(() =>
      expect(codeRuntime("user-1").modelLabel).toBe("Kimi K2.7 Code")
    )
  })

  it("knows the account's default model as one in use", async () => {
    mocks.dittoCodeModel = "openai/gpt-5.5"
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByTestId("code-harness-picker"))
    const option = screen
      .getAllByTestId("code-model-option")
      .find((el) => el.dataset.modelRef?.endsWith("openai/gpt-5.5"))!
    await fireEvent.click(option)
    expect(mocks.ask.mock.calls[0]![2]).toEqual({
      inUse: true,
      dittoKeyOnly: true,
    })
  })

  it("shows default harness, searches and selects a coding model, and resets to default", async () => {
    const client = new QueryClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))

    const trigger = screen.getByTestId("code-harness-picker")
    expect(trigger).toHaveTextContent("Ditto Code")
    expect(trigger).toHaveAttribute("data-harness", "ditto-code")

    await fireEvent.click(trigger)
    const search = screen.getByRole("searchbox", {
      name: "Search coding models",
    })
    await fireEvent.input(search, { target: { value: "kimi" } })

    const modelBtn = screen.getByRole("option", { name: /Kimi K2\.7 Code/ })
    await fireEvent.click(modelBtn)

    expect(codeRuntime("user-1")).toEqual({
      model: "openrouter::moonshotai/kimi-k2.7-code",
      modelLabel: "Kimi K2.7 Code",
    })
    expect(trigger).toHaveTextContent("Ditto Code · Kimi K2.7 Code")

    // Reopen and reset to default.
    await fireEvent.click(trigger)
    await fireEvent.click(screen.getByTestId("code-harness-reset"))
    expect(codeRuntime("user-1")).toEqual({})
    expect(trigger).toHaveTextContent("Ditto Code")
  })

  it("allows switching to a connected BYO harness and routes unconnected harnesses to Connect", async () => {
    const client = new QueryClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))

    const trigger = screen.getByTestId("code-harness-picker")
    await fireEvent.click(trigger)

    // Claude Code has no enabled key: option is disabled, Connect button opens key settings.
    const claudeOpt = screen.getByTestId("code-harness-option-claude-code")
    expect(claudeOpt).toBeDisabled()

    // Codex has an enabled OpenAI key: selectable and updates per-task runtime.
    const codexOpt = screen.getByTestId("code-harness-option-codex")
    expect(codexOpt).not.toBeDisabled()
    await fireEvent.click(codexOpt)

    expect(codeRuntime("user-1")).toEqual({ harness: "codex" })
    expect(trigger).toHaveTextContent("Codex")
    expect(trigger).toHaveAttribute("data-harness", "codex")

    // Reopen and click Connect next to Claude Code.
    await fireEvent.click(trigger)
    const connectButtons = screen.getAllByRole("button", { name: "Connect" })
    await fireEvent.click(connectButtons[0]!)
    expect(mocks.openProviderKeys).toHaveBeenCalledExactlyOnceWith("claude")
  })

  it("opens Ditto Code settings from the picker footer", async () => {
    const client = new QueryClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))

    await fireEvent.click(screen.getByTestId("code-harness-picker"))
    await fireEvent.click(
      screen.getByRole("button", { name: "Code settings…" })
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("ditto-code")
  })

  it("renders the no-matching-models status outside the model listbox", async () => {
    const client = new QueryClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))

    await fireEvent.click(screen.getByTestId("code-harness-picker"))
    const search = screen.getByRole("searchbox", {
      name: "Search coding models",
    })
    await fireEvent.input(search, { target: { value: "nonexistent-xyz" } })

    const status = screen.getByRole("status")
    expect(status).toHaveTextContent("No matching coding models.")
    expect(status.closest("[role='listbox']")).toBeNull()
  })

  it("navigates enabled options with ArrowDown/ArrowUp scoped to each listbox", async () => {
    const client = new QueryClient()
    render(() => (
      <QueryClientProvider client={client}>
        <CodeComposerHarness />
      </QueryClientProvider>
    ))

    await fireEvent.click(screen.getByTestId("code-harness-picker"))

    // Harness listbox: enabled options are ditto-code and codex (claude-code/cursor/antigravity disabled).
    const harnessListbox = screen.getByRole("listbox", {
      name: "Execution harness",
    })
    const dittoOpt = screen.getByTestId("code-harness-option-ditto-code")
    const codexOpt = screen.getByTestId("code-harness-option-codex")
    dittoOpt.focus()
    expect(document.activeElement).toBe(dittoOpt)
    await fireEvent.keyDown(harnessListbox, { key: "ArrowDown" })
    expect(document.activeElement).toBe(codexOpt)
    // Wraps within harness listbox without crossing into model listbox.
    await fireEvent.keyDown(harnessListbox, { key: "ArrowDown" })
    expect(document.activeElement).toBe(dittoOpt)

    // Model listbox: ArrowDown / ArrowUp moves among model options.
    const modelListbox = screen.getByRole("listbox", { name: "Coding model" })
    const defaultModelOpt = screen.getByTestId("code-model-option-default")
    const modelOptions = screen.getAllByTestId("code-model-option")
    defaultModelOpt.focus()
    await fireEvent.keyDown(modelListbox, { key: "ArrowDown" })
    expect(document.activeElement).toBe(modelOptions[0])
    await fireEvent.keyDown(modelListbox, { key: "ArrowUp" })
    expect(document.activeElement).toBe(defaultModelOpt)
  })
})
