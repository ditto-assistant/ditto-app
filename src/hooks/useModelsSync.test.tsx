import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { LLMModel, PromptModelsParams } from "@/api/services"
import { getPromptModels } from "@/api/services"
import { useModelsSync } from "./useModelsSync"

vi.mock("@/api/services", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/services")>()
  return {
    ...actual,
    getPromptModels: vi.fn(),
  }
})

const mockGetPromptModels = vi.mocked(getPromptModels)

const mockModels: LLMModel[] = [
  {
    name: "gpt-4",
    displayName: "GPT-4",
    description: "GPT-4",
    version: "1",
    provider: "OpenAI",
    modelFamily: "gpt-4",
    modelFamilyDisplayName: "GPT-4",
    modelFlavor: "default",
    speedLevel: 3,
    intelligenceLevel: 4,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "mage",
    personality: "helpful",
    specialAbility: "reasoning",
    strengths: "general",
    weaknesses: "cost",
    avatarStyle: "default",
    minimumTier: 0,
    supportsTools: true,
    isDateTagged: false,
    attachableImageCount: 0,
    costPerMillionInputTokens: 0,
    costPerMillionOutputTokens: 0,
    zeroDataRetentionSupported: true,
    attachableAudioFiles: 0,
    maxReasoningLevel: 0,
    recommended: true,
    contextLength: 8192,
    releaseTimestamp: 1_678_761_600_000,
  },
  {
    name: "claude-3",
    displayName: "Claude 3",
    description: "Claude 3",
    version: "1",
    provider: "Anthropic",
    modelFamily: "claude-3",
    modelFamilyDisplayName: "Claude 3",
    modelFlavor: "default",
    speedLevel: 3,
    intelligenceLevel: 4,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "mage",
    personality: "helpful",
    specialAbility: "reasoning",
    strengths: "general",
    weaknesses: "cost",
    avatarStyle: "default",
    minimumTier: 0,
    supportsTools: true,
    isDateTagged: false,
    attachableImageCount: 1,
    costPerMillionInputTokens: 15,
    costPerMillionOutputTokens: 75,
    zeroDataRetentionSupported: false,
    attachableAudioFiles: 0,
    maxReasoningLevel: 2,
    recommended: false,
    contextLength: 200000,
    releaseTimestamp: 1_709_529_600_000,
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
    mockGetPromptModels.mockReset()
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

  it("should fetch all models with pagination", async () => {
    mockGetPromptModels.mockImplementation(
      async (params?: PromptModelsParams) => {
        const page = params?.page ?? 1
        if (page === 1) {
          return {
            ok: {
              items: [mockModels[0]],
              nextPage: 2,
              page: 1,
              pageSize: 100,
            },
          }
        }

        if (page === 2) {
          return {
            ok: {
              items: [mockModels[1]],
              nextPage: 0,
              page: 2,
              pageSize: 100,
            },
          }
        }

        return {
          ok: {
            items: [],
            nextPage: 0,
            page,
            pageSize: 100,
          },
        }
      }
    )

    const sync = renderModelsSync()

    await waitFor(() => {
      expect(sync().allModels().length).toBeGreaterThan(0)
    })

    expect(sync().allModels()).toHaveLength(2)
    expect(mockGetPromptModels).toHaveBeenCalledTimes(2)
  })

  it("should filter models by search term", async () => {
    mockGetPromptModels.mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: 0,
        page: 1,
        pageSize: 100,
      },
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), search: "gpt" })

    expect(sync().filteredModels()).toHaveLength(1)
    expect(sync().filteredModels()[0].name).toBe("gpt-4")
  })

  it("should filter models by pricing", async () => {
    mockGetPromptModels.mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: 0,
        page: 1,
        pageSize: 100,
      },
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), pricing: "free" })

    expect(sync().filteredModels()).toHaveLength(1)
    expect(sync().filteredModels()[0].name).toBe("gpt-4")

    sync().setFilters({ ...sync().filters(), pricing: "paid" })

    expect(sync().filteredModels()).toHaveLength(1)
    expect(sync().filteredModels()[0].name).toBe("claude-3")
  })

  it("should filter models by capabilities", async () => {
    mockGetPromptModels.mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: 0,
        page: 1,
        pageSize: 100,
      },
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      expect(sync().allModels()).toHaveLength(2)
    })

    sync().setFilters({ ...sync().filters(), capability: "image" })

    expect(sync().filteredModels()).toHaveLength(1)
    expect(sync().filteredModels()[0].name).toBe("claude-3")
  })

  it("should sort models by release date", async () => {
    mockGetPromptModels.mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: 0,
        page: 1,
        pageSize: 100,
      },
    })

    const sync = renderModelsSync()

    await waitFor(() => {
      expect(sync().allModels()).toHaveLength(2)
    })

    expect(sync().filteredModels()[0].name).toBe("claude-3")
    expect(sync().filteredModels()[1].name).toBe("gpt-4")

    sync().setFilters({ ...sync().filters(), releaseSort: "release_asc" })

    expect(sync().filteredModels()[0].name).toBe("gpt-4")
    expect(sync().filteredModels()[1].name).toBe("claude-3")
  })
})
