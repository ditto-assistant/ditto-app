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
    const models = [
      {
        name: "test-model",
        displayName: "Test model",
        catalogProvider: "openrouter",
        provider: "Test",
        supportsTools: true,
        costPerMillionInputTokens: 1,
        costPerMillionOutputTokens: 2,
      },
    ]
    return {
      promptFilters: filters,
      setPromptFilters: setFilters,
      promptModels: () => models,
      filteredPromptModels: () => models,
      isLoadingPromptModels: () => false,
      hasNextPromptModels: () => false,
    }
  },
}))
vi.mock("@/api/userPreferences", () => ({ updateUserPreferences: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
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
const flags = { features: { multi_harness: true } }
let client: QueryClient
let setRevision: (n: number) => number
beforeEach(() => {
  client = new QueryClient()
  state.uid = "a"
  const [revision, update] = createSignal(0)
  state.revision = revision
  setRevision = update
  state.fetch.mockReset()
  state.fetch.mockImplementation(() => new Promise(() => {}))
  client.setQueryData(["user", "a"], structuredClone(profile))
  client.setQueryData(["keyStorage", "a"], structuredClone(keys))
  client.setQueryData(["features", "a"], structuredClone(flags))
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
  const input = screen.getByPlaceholderText(/Always write tests/)
  fireEvent.input(input, { target: { value: "Unsaved instructions" } })
  flush()
  input.focus()
  return input
}
describe("Ditto Code settings query resets", () => {
  it("keeps model rows from shrinking inside the scrollable catalog", () => {
    mount()
    const model = screen.getByRole("button", { name: /Test model/ })
    expect(model).toHaveClass("shrink-0")
    expect(model.parentElement).toHaveClass("flex-col", "overflow-auto")
  })

  it.each(["user", "keyStorage", "features"])(
    "preserves instructions and harness controls through %s reset",
    async (key) => {
      const input = mount()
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
        expect(screen.getByPlaceholderText(/Always write tests/)).toBe(input)
        expect(input).toHaveValue("Unsaved instructions")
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
            : key === "keyStorage"
              ? keys
              : flags
        )
      )
      await waitFor(() =>
        expect(client.getQueryState([key, "a"])).toMatchObject({
          status: "success",
          fetchStatus: "idle",
        })
      )
      expect(input).toHaveValue("Unsaved instructions")
      expect(document.activeElement).toBe(input)
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      flush()
      expect(input).toHaveValue(
        key === "user" ? "Server updated" : "Saved instructions"
      )
    }
  )
  it("clears the draft when switching to another cached account and applies disabled keys/flags", async () => {
    mount()
    client.setQueryData(["user", "b"], {
      preferences: { dittoCode: { customInstructions: "Other user" } },
    })
    client.setQueryData(["keyStorage", "b"], structuredClone(keys))
    client.setQueryData(["features", "b"], structuredClone(flags))
    state.uid = "b"
    setRevision(1)
    flush()
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/Always write tests/)).toHaveValue(
        "Other user"
      )
    )
    expect(screen.getByText("openai/gpt-6-sol (default)")).toBeInTheDocument()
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
    client.setQueryData(
      ["features", "b"],
      { features: {} },
      { updatedAt: Date.now() + 2 }
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Default harness" })
      ).toBeNull()
    )
  })
})
