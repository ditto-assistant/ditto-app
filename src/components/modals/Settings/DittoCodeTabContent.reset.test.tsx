import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DittoCodeTabContent from "./DittoCodeTabContent"

const state = vi.hoisted(() => ({
  uid: "a",
  revision: (() => 0) as () => number,
  fetch: vi.fn<() => Promise<unknown>>(),
  openInstructionScope: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  openProviderKeys: vi.fn(),
  refetchPromptModels: vi.fn(),
  manualModels: true as boolean | undefined,
  billingError: false,
  models: [] as object[],
  modelsError: false,
  ask: vi.fn(),
  savePreferences: vi.fn(),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    query: { isError: state.billingError },
    snapshot: () =>
      state.manualModels === undefined
        ? undefined
        : {
            billingModel: "flexible_credits",
            status: "active",
            features: { manualModels: state.manualModels },
          },
  }),
}))
vi.mock("@/hooks/useHomeScreen", async (original) => ({
  ...(await original<object>()),
  setSettingsSurfaceTab: state.setSettingsSurfaceTab,
}))
vi.mock("@/lib/providerKeys", () => ({
  openProviderKeys: state.openProviderKeys,
}))
vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({
    maybeWarnBeforeModelSelect: state.ask,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return { uid: state.uid }
    },
  }),
}))
vi.mock("@/lib/useDittoQuery", async () => {
  const { useQuery } = await import("@tanstack/solid-query")
  return {
    useDittoQuery: (options: { queryKey: string | string[] }) =>
      useQuery(() => {
        state.revision()
        return {
          queryKey: [
            ...(typeof options.queryKey === "string"
              ? [options.queryKey]
              : options.queryKey),
            state.uid,
          ],
          queryFn: state.fetch,
          staleTime: Infinity,
          retry: false,
        }
      }),
  }
})
vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => {
    const [filters, setFilters] = createSignal({
      search: "",
      catalogProvider: "openrouter",
    })
    return {
      promptFilters: filters,
      setPromptFilters: setFilters,
      promptModels: () => state.models,
      filteredPromptModels: () => state.models,
      isLoadingPromptModels: () => false,
      isErrorPromptModels: () => state.modelsError,
      refetchPromptModels: state.refetchPromptModels,
      hasNextPromptModels: () => false,
    }
  },
}))
vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: state.savePreferences,
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/lib/settingsDeepLinks", async (original) => ({
  ...(await original<object>()),
  openInstructionScope: state.openInstructionScope,
}))
const testModel = {
  name: "test-model",
  displayName: "Test model",
  catalogProvider: "openrouter",
  provider: "Test",
  supportsTools: true,
  costPerMillionInputTokens: 1,
  costPerMillionOutputTokens: 2,
}
const profile = {
  preferences: {
    dittoCode: {
      model: "test-model",
      customInstructions: "Saved instructions",
      harness: "codex",
    },
  },
}
const keys = { keys: [{ provider: "openai", configured: true, enabled: true }] }
let client: QueryClient
let setRevision: (n: number) => number
beforeEach(() => {
  client = new QueryClient()
  state.uid = "a"
  const [revision, update] = createSignal(0)
  state.revision = revision
  setRevision = update
  state.fetch.mockReset()
  state.ask.mockReset()
  state.savePreferences.mockReset()
  state.openInstructionScope.mockReset()
  state.setSettingsSurfaceTab.mockReset()
  state.openProviderKeys.mockReset()
  state.refetchPromptModels.mockReset()
  state.manualModels = true
  state.billingError = false
  state.models = [testModel]
  state.modelsError = false
  state.fetch.mockImplementation(() => new Promise(() => {}))
  client.setQueryData(["user", "a"], structuredClone(profile))
  client.setQueryData(["keyStorage", "a"], structuredClone(keys))
})
afterEach(() => {
  cleanup()
  client.clear()
})
function mount() {
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>Suspended</p>}>
        <DittoCodeTabContent />
      </Loading>
    </QueryClientProvider>
  ))
  flush()
}
// The model search is the draft this page owns now that its instructions are
// edited in Instructions & style (DITTO-2124).
function mountWithSearchDraft() {
  mount()
  const input = screen.getByPlaceholderText(/Search tool-capable models/)
  fireEvent.input(input, { target: { value: "gpt" } })
  flush()
  input.focus()
  return input as HTMLInputElement
}
describe("Ditto Code settings query resets", () => {
  it("saves a model only after the question, and knows the one in use", async () => {
    state.models = [
      testModel,
      { ...testModel, name: "other-model", displayName: "Other model" },
    ]
    mount()
    fireEvent.click(screen.getByRole("button", { name: /Test model/ }))
    expect(state.ask.mock.calls[0]![2]).toEqual({
      inUse: true,
      dittoKeyOnly: true,
    })
    state.ask.mockClear()
    fireEvent.click(screen.getByRole("button", { name: /Other model/ }))
    flush()
    expect(state.ask.mock.calls[0]![0].name).toBe("other-model")
    expect(state.ask.mock.calls[0]![2]).toEqual({
      inUse: false,
      dittoKeyOnly: true,
    })
    // Cancel is never calling back.
    await Promise.resolve()
    expect(state.savePreferences).not.toHaveBeenCalled()
    state.ask.mock.calls[0]![1]()
    await waitFor(() => expect(state.savePreferences).toHaveBeenCalledOnce())
  })

  it("keeps model rows from shrinking inside the scrollable catalog", () => {
    mount()
    const model = screen.getByRole("button", { name: /Test model/ })
    expect(model).toHaveClass("shrink-0")
    expect(model.parentElement).toHaveClass("flex-col", "overflow-auto")
  })

  it.each(["user", "keyStorage"])(
    "preserves the search draft and harness controls through %s reset",
    async (key) => {
      const input = mountWithSearchDraft()
      const codex = screen.getByRole("button", {
        name: "Codex Runs on your OpenAI account",
      })
      expect(codex).not.toBeDisabled()
      let resolve!: (data: unknown) => void
      state.fetch.mockImplementation(
        () =>
          new Promise((done) => {
            resolve = done
          })
      )
      void client.resetQueries({ queryKey: [key, "a"], exact: true })
      await waitFor(() => {
        expect(client.getQueryState([key, "a"])).toMatchObject({
          status: "pending",
          fetchStatus: "fetching",
        })
        expect(screen.queryByText("Suspended")).toBeNull()
        expect(screen.getByPlaceholderText(/Search tool-capable models/)).toBe(
          input
        )
        expect(input).toHaveValue("gpt")
        expect(document.activeElement).toBe(input)
        expect(
          screen.getByRole("button", {
            name: "Codex Runs on your OpenAI account",
          })
        ).toBe(codex)
        expect(codex).not.toBeDisabled()
      })
      resolve(
        structuredClone(
          key === "user"
            ? {
                preferences: {
                  dittoCode: {
                    ...profile.preferences.dittoCode,
                    customInstructions: "Server updated",
                  },
                },
              }
            : keys
        )
      )
      await waitFor(() =>
        expect(client.getQueryState([key, "a"])).toMatchObject({
          status: "success",
          fetchStatus: "idle",
        })
      )
      expect(input).toHaveValue("gpt")
      expect(document.activeElement).toBe(input)
      expect(
        screen.getByText(
          key === "user" ? "Server updated" : "Saved instructions"
        )
      ).toBeInTheDocument()
    }
  )
  // Ditto Code's instructions are edited in Instructions & style now
  // (DITTO-2124), and Teleport now has its own tab under Data controls.
  it("links its instructions to Instructions & style without embedding Teleport", () => {
    mount()
    expect(screen.queryByPlaceholderText(/Always write tests/)).toBeNull()
    expect(screen.getByText("Saved instructions")).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Edit in Instructions & style" })
    )
    expect(state.openInstructionScope).toHaveBeenCalledWith("scope:ditto-code")
    expect(screen.queryByRole("region", { name: "Teleport" })).toBeNull()
  })

  it("shows the next account's saved instructions and applies disabled keys", async () => {
    mount()
    client.setQueryData(["user", "b"], {
      preferences: { dittoCode: { customInstructions: "Other user" } },
    })
    client.setQueryData(["keyStorage", "b"], structuredClone(keys))
    state.uid = "b"
    setRevision(1)
    flush()
    await waitFor(() =>
      expect(screen.getByText("Other user")).toBeInTheDocument()
    )
    expect(screen.getByText("GPT-6.1 Sol (default)")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    client.setQueryData(
      ["keyStorage", "b"],
      { keys: [] },
      { updatedAt: Date.now() + 1 }
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Codex Runs on your OpenAI account",
        })
      ).toBeDisabled()
    )
    // multi_harness is retired: the picker shows with no feature flags.
    expect(
      screen.getByRole("heading", { name: "Default coding agent" })
    ).toBeInTheDocument()
  })
})

describe("Ditto Code model picker without models to pick", () => {
  const noMatch = "No tool-capable models match your search."
  const planNote = /Picking a model needs Pro or your own provider key/
  const setKeys = (next: object[]) =>
    client.setQueryData(["keyStorage", "a"], { keys: next })
  const openAIKey = {
    provider: "openai",
    label: "",
    configured: true,
    enabled: true,
  }
  beforeEach(() => {
    state.models = []
  })

  it("explains the plan limit and links to plans and keys", () => {
    state.manualModels = false
    setKeys([])
    mount()
    expect(screen.getByText(planNote)).toBeInTheDocument()
    expect(screen.queryByText(noMatch)).toBeNull()
    expect(
      screen.queryByPlaceholderText(/Search tool-capable models/)
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
    expect(state.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
    fireEvent.click(screen.getByRole("button", { name: "Add a provider key" }))
    expect(state.openProviderKeys).toHaveBeenCalledOnce()
  })

  // An Instant key runs models too, though chat's own check leaves it out.
  it.each(["openai", "instant"])(
    "keeps the picker for a plan-limited account with its own %s key",
    (provider) => {
      state.manualModels = false
      setKeys([{ ...openAIKey, provider }])
      mount()
      expect(screen.queryByText(planNote)).toBeNull()
      expect(
        screen.getByText("Your provider keys don't run any OpenRouter models.")
      ).toBeInTheDocument()
    }
  )

  it("blames the search only when something was searched", () => {
    mount()
    expect(screen.queryByText(noMatch)).toBeNull()
    expect(
      screen.getByText(
        "No tool-capable OpenRouter models are available right now."
      )
    ).toBeInTheDocument()
    fireEvent.input(screen.getByPlaceholderText(/Search tool-capable models/), {
      target: { value: "zzz" },
    })
    flush()
    expect(screen.getByText(noMatch)).toBeInTheDocument()
  })

  it("waits for the plan before saying anything about it", () => {
    state.manualModels = undefined
    setKeys([])
    mount()
    expect(screen.getByText("Loading models…")).toBeInTheDocument()
    expect(screen.queryByText(planNote)).toBeNull()
  })

  it("does not claim a plan limit when the plan could not be read", () => {
    state.manualModels = undefined
    state.billingError = true
    setKeys([])
    mount()
    expect(screen.queryByText("Loading models…")).toBeNull()
    expect(screen.queryByText(planNote)).toBeNull()
  })

  it("offers a retry when the models could not be loaded", () => {
    state.modelsError = true
    mount()
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't load models/)
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(state.refetchPromptModels).toHaveBeenCalledOnce()
  })

  it("names a saved model that is no longer listed", () => {
    client.setQueryData(["user", "a"], {
      preferences: {
        dittoCode: { model: "openrouter::anthropic/claude-opus-5-5" },
      },
    })
    mount()
    expect(screen.getByText("OpenRouter: Claude Opus 5.5")).toBeInTheDocument()
  })
})
