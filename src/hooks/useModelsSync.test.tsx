import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { For, Loading } from "solid-js"
import type { OpenRouterModel } from "@/api/openRouterModels"
import { fetchOpenRouterModelsPage } from "@/api/openRouterModelsSync"
import { useModelsSync } from "./useModelsSync"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "test-user" }),
  }),
}))

vi.mock("@/api/openRouterModelsSync", () => ({
  fetchOpenRouterModelsPage: vi.fn(),
}))

const mockFetchOpenRouterModelsPage = vi.mocked(fetchOpenRouterModelsPage)

const emptyFilterOptions = {
  providers: [],
  inputModalities: [],
  supportedParameters: [],
  flags: [],
}

const openRouterFixtures: OpenRouterModel[] = [
  {
    id: "openai/gpt-4",
    name: "GPT-4",
    pricing: { prompt: "0", completion: "0" },
    free: true,
    recommended: true,
    created: 1_678_761_600_000,
    contextLength: 8192,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: [],
  },
  {
    id: "anthropic/claude-3",
    name: "Claude 3",
    pricing: { prompt: "0.000015", completion: "0.000075" },
    free: false,
    recommended: false,
    created: 1_709_529_600_000,
    contextLength: 200000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["reasoning"],
  },
]

describe("useModelsSync", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    mockFetchOpenRouterModelsPage.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function renderModelsSync() {
    let sync!: ReturnType<typeof useModelsSync>

    const Harness = () => {
      sync = useModelsSync()
      return null
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    return () => sync
  }

  it("retains model rows and filter focus under Suspense through a real catalog reset", async () => {
    const response = {
      models: openRouterFixtures,
      recommendedModelIds: [],
      filterOptions: emptyFilterOptions,
      page: 1,
      nextPage: 0,
      pageSize: 100,
    }
    mockFetchOpenRouterModelsPage.mockResolvedValue(response)
    const View = () => {
      const sync = useModelsSync()
      return (
        <div>
          <input aria-label="Model draft" />
          <For each={sync.allModels()}>
            {(model) => <button>{model.displayName}</button>}
          </For>
          <span>{sync.syncedAt()}</span>
        </div>
      )
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Loading fallback={<p>Suspended</p>}>
          <View />
        </Loading>
      </QueryClientProvider>
    ))
    const original = await screen.findByRole("button", { name: "GPT-4" })
    const draft = screen.getByRole("textbox", { name: "Model draft" })
    draft.focus()
    let resolve!: (value: typeof response) => void
    mockFetchOpenRouterModelsPage.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const key = ["models", "sync", "openrouter", "catalog", "test-user"]
    const reset = queryClient.resetQueries({ queryKey: key, exact: true })
    await waitFor(() =>
      expect(queryClient.getQueryState(key)).toMatchObject({
        status: "pending",
        fetchStatus: "fetching",
      })
    )
    flush()
    expect(screen.queryByText("Suspended")).toBeNull()
    flush()
    expect(screen.getByRole("button", { name: "GPT-4" })).toBe(original)
    flush()
    expect(document.activeElement).toBe(draft)
    resolve({ ...response, models: [...openRouterFixtures].reverse() })
    await reset
    await waitFor(() =>
      expect(queryClient.getQueryState(key)).toMatchObject({
        status: "success",
        fetchStatus: "idle",
      })
    )
    flush()
    expect(screen.getByRole("button", { name: "GPT-4" })).toBe(original)
    flush()
    expect(document.activeElement).toBe(draft)
    queryClient.setQueryData(key, { models: [], syncedAt: Date.now() + 1 })
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "GPT-4" })).toBeNull()
    )
  })

  it("refreshes a stale catalog on focus, not on a timer", async () => {
    vi.useFakeTimers()
    try {
      mockFetchOpenRouterModelsPage.mockReset().mockResolvedValue({
        models: [openRouterFixtures[0]],
        recommendedModelIds: [],
        filterOptions: emptyFilterOptions,
        page: 1,
        nextPage: 0,
        pageSize: 100,
      })
      const Picker = () => {
        useModelsSync()
        return null
      }
      focusManager.setFocused(true)
      render(() => (
        <QueryClientProvider client={queryClient}>
          <Picker />
        </QueryClientProvider>
      ))
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(mockFetchOpenRouterModelsPage).toHaveBeenCalledTimes(1)

      focusManager.setFocused(false)
      focusManager.setFocused(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(mockFetchOpenRouterModelsPage).toHaveBeenCalledTimes(2)
    } finally {
      focusManager.setFocused(undefined)
      vi.useRealTimers()
    }
  })

  it("should fetch all OpenRouter models with pagination", async () => {
    mockFetchOpenRouterModelsPage.mockImplementation(async ({ page }) => {
      if (page === 1) {
        return {
          models: [openRouterFixtures[0]],
          recommendedModelIds: [],
          filterOptions: emptyFilterOptions,
          page: 1,
          nextPage: 2,
          pageSize: 100,
        }
      }

      if (page === 2) {
        return {
          models: [openRouterFixtures[1]],
          recommendedModelIds: [],
          filterOptions: emptyFilterOptions,
          page: 2,
          nextPage: 0,
          pageSize: 100,
        }
      }

      return {
        models: [],
        recommendedModelIds: [],
        filterOptions: emptyFilterOptions,
        page,
        nextPage: 0,
        pageSize: 100,
      }
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      flush()
      expect(sync().allModels().length).toBeGreaterThan(0)
    })

    flush()
    expect(sync().allModels()).toHaveLength(2)
    flush()
    expect(mockFetchOpenRouterModelsPage).toHaveBeenCalledTimes(2)
    flush()
    expect(mockFetchOpenRouterModelsPage).toHaveBeenCalledWith(
      expect.objectContaining({ includeLegacy: true })
    )
  })

  it("should filter models by search term", async () => {
    mockFetchOpenRouterModelsPage.mockResolvedValue({
      models: openRouterFixtures,
      recommendedModelIds: [],
      filterOptions: emptyFilterOptions,
      page: 1,
      nextPage: 0,
      pageSize: 100,
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      flush()
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), search: "gpt" })

    flush()
    expect(sync().filteredModels()).toHaveLength(1)
    flush()
    expect(sync().filteredModels()[0].name).toBe("openai/gpt-4")
  })

  it("should filter models by pricing", async () => {
    mockFetchOpenRouterModelsPage.mockResolvedValue({
      models: openRouterFixtures,
      recommendedModelIds: [],
      filterOptions: emptyFilterOptions,
      page: 1,
      nextPage: 0,
      pageSize: 100,
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      flush()
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), pricing: "free" })

    flush()
    expect(sync().filteredModels()).toHaveLength(1)
    flush()
    expect(sync().filteredModels()[0].name).toBe("openai/gpt-4")

    sync().setFilters({ ...sync().filters(), pricing: "paid" })

    flush()
    expect(sync().filteredModels()).toHaveLength(1)
    flush()
    expect(sync().filteredModels()[0].name).toBe("anthropic/claude-3")
  })

  it("should filter models by capabilities", async () => {
    mockFetchOpenRouterModelsPage.mockResolvedValue({
      models: openRouterFixtures,
      recommendedModelIds: [],
      filterOptions: emptyFilterOptions,
      page: 1,
      nextPage: 0,
      pageSize: 100,
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      flush()
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), capability: "image" })

    flush()
    expect(sync().filteredModels()).toHaveLength(1)
    flush()
    expect(sync().filteredModels()[0].name).toBe("anthropic/claude-3")
  })

  it("should sort models by release date", async () => {
    mockFetchOpenRouterModelsPage.mockResolvedValue({
      models: openRouterFixtures,
      recommendedModelIds: [],
      filterOptions: emptyFilterOptions,
      page: 1,
      nextPage: 0,
      pageSize: 100,
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      flush()
      expect(sync().allModels()).toHaveLength(2)
    })

    flush()
    expect(sync().filteredModels()[0].name).toBe("anthropic/claude-3")
    flush()
    expect(sync().filteredModels()[1].name).toBe("openai/gpt-4")

    sync().setFilters({ ...sync().filters(), releaseSort: "release_asc" })

    flush()
    expect(sync().filteredModels()[0].name).toBe("openai/gpt-4")
    flush()
    expect(sync().filteredModels()[1].name).toBe("anthropic/claude-3")
  })

  it("should report loading while the first fetch is in flight", async () => {
    let resolveFetch!: () => void
    const fetchPromise = new Promise<void>((resolve) => {
      resolveFetch = resolve
    })

    mockFetchOpenRouterModelsPage.mockImplementation(async () => {
      await fetchPromise
      return {
        models: openRouterFixtures,
        recommendedModelIds: [],
        filterOptions: emptyFilterOptions,
        page: 1,
        nextPage: 0,
        pageSize: 100,
      }
    })

    const sync = renderModelsSync()

    flush()
    expect(sync().isLoading()).toBe(true)
    flush()
    expect(sync().isSyncing()).toBe(true)

    resolveFetch()

    await waitFor(() => {
      flush()
      expect(sync().isLoading()).toBe(false)
    })

    flush()
    expect(sync().allModels()).toHaveLength(2)
  })
})
