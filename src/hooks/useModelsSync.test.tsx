import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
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

  it("exposes models after the first page while pagination continues", async () => {
    let releasePage2!: () => void
    const page2Gate = new Promise<void>((resolve) => {
      releasePage2 = resolve
    })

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

      await page2Gate

      return {
        models: [openRouterFixtures[1]],
        recommendedModelIds: [],
        filterOptions: emptyFilterOptions,
        page: 2,
        nextPage: 0,
        pageSize: 100,
      }
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      expect(sync().allModels()).toHaveLength(1)
    })

    expect(sync().isSyncing()).toBe(true)

    releasePage2()

    await waitFor(() => {
      expect(sync().allModels()).toHaveLength(2)
      expect(sync().isSyncing()).toBe(false)
    })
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
      expect(sync().allModels().length).toBeGreaterThan(0)
    })

    expect(sync().allModels()).toHaveLength(2)
    expect(mockFetchOpenRouterModelsPage).toHaveBeenCalledTimes(2)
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
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), search: "gpt" })

    expect(sync().filteredModels()).toHaveLength(1)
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
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), pricing: "free" })

    expect(sync().filteredModels()).toHaveLength(1)
    expect(sync().filteredModels()[0].name).toBe("openai/gpt-4")

    sync().setFilters({ ...sync().filters(), pricing: "paid" })

    expect(sync().filteredModels()).toHaveLength(1)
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
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), capability: "image" })

    expect(sync().filteredModels()).toHaveLength(1)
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
      expect(sync().allModels()).toHaveLength(2)
    })

    expect(sync().filteredModels()[0].name).toBe("anthropic/claude-3")
    expect(sync().filteredModels()[1].name).toBe("openai/gpt-4")

    sync().setFilters({ ...sync().filters(), releaseSort: "release_asc" })

    expect(sync().filteredModels()[0].name).toBe("openai/gpt-4")
    expect(sync().filteredModels()[1].name).toBe("anthropic/claude-3")
  })
})
