import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderHook, waitFor } from "@solidjs/testing-library"
import { useModelsSync } from "./useModelsSync"
import * as services from "@/api/services"

// Mock the solid-query
vi.mock("@tanstack/solid-query", () => ({
  useQuery: (params: any) => {
    return {
      data: params.queryFn ? { items: [] } : undefined,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
      isRefetching: false,
    }
  },
}))

// Mock the API service
const mockModels = [
  {
    name: "gpt-4",
    provider: "OpenAI",
    modelFamilyDisplayName: "GPT-4",
    releaseTimestamp: "2023-03-14T00:00:00Z",
    costPerMillionInputTokens: 0,
    costPerMillionOutputTokens: 0,
    zeroDataRetentionSupported: true,
    attachableImageCount: 0,
    attachableAudioFiles: 0,
    maxReasoningLevel: 0,
    recommended: true,
    contextLength: 8192,
  },
  {
    name: "claude-3",
    provider: "Anthropic",
    modelFamilyDisplayName: "Claude 3",
    releaseTimestamp: "2024-03-04T00:00:00Z",
    costPerMillionInputTokens: 15,
    costPerMillionOutputTokens: 75,
    zeroDataRetentionSupported: false,
    attachableImageCount: 1,
    attachableAudioFiles: 0,
    maxReasoningLevel: 2,
    recommended: false,
    contextLength: 200000,
  },
]

vi.mock("@/api/services", () => ({
  getPromptModels: vi.fn(),
}))

describe("useModelsSync", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should fetch all models with pagination", async () => {
    // Mock the API to return paginated results
    (services.getPromptModels as jest.Mock).mockImplementation(({ page }) => {
      if (page === 1) {
        return Promise.resolve({
          ok: {
            items: [mockModels[0]],
            nextPage: 2,
            page: 1,
          },
        })
      } else if (page === 2) {
        return Promise.resolve({
          ok: {
            items: [mockModels[1]],
            nextPage: undefined,
            page: 2,
          },
        })
      }
      return Promise.resolve({
        ok: {
          items: [],
          nextPage: undefined,
          page,
        },
      })
    })

    const { result } = renderHook(() => useModelsSync())
    
    // Wait for the hook to fetch data
    await waitFor(() => {
      expect(result.allModels().length).toBeGreaterThan(0)
    })

    // Should have fetched all models
    expect(result.allModels()).toHaveLength(2)
    expect(services.getPromptModels).toHaveBeenCalledTimes(2)
  })

  it("should filter models by search term", async () => {
    (services.getPromptModels as jest.Mock).mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: undefined,
        page: 1,
      },
    })

    const { result } = renderHook(() => useModelsSync())
    
    // Set search filter
    result.setFilters({ search: "gpt" })
    
    // Should filter models
    expect(result.filteredModels()).toHaveLength(1)
    expect(result.filteredModels()[0].name).toBe("gpt-4")
  })

  it("should filter models by pricing", async () => {
    (services.getPromptModels as jest.Mock).mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: undefined,
        page: 1,
      },
    })

    const { result } = renderHook(() => useModelsSync())
    
    // Set pricing filter to free
    result.setFilters({ pricing: "free" })
    
    // Should filter models
    expect(result.filteredModels()).toHaveLength(1)
    expect(result.filteredModels()[0].name).toBe("gpt-4")
    
    // Set pricing filter to paid
    result.setFilters({ pricing: "paid" })
    
    // Should filter models
    expect(result.filteredModels()).toHaveLength(1)
    expect(result.filteredModels()[0].name).toBe("claude-3")
  })

  it("should filter models by capabilities", async () => {
    (services.getPromptModels as jest.Mock).mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: undefined,
        page: 1,
      },
    })

    const { result } = renderHook(() => useModelsSync())
    
    // Set capability filter to image
    result.setFilters({ capability: "image" })
    
    // Should filter models
    expect(result.filteredModels()).toHaveLength(1)
    expect(result.filteredModels()[0].name).toBe("claude-3")
  })

  it("should sort models by release date", async () => {
    (services.getPromptModels as jest.Mock).mockResolvedValue({
      ok: {
        items: mockModels,
        nextPage: undefined,
        page: 1,
      },
    })

    const { result } = renderHook(() => useModelsSync())
    
    // Default should be release_desc
    expect(result.filteredModels()[0].name).toBe("claude-3")
    expect(result.filteredModels()[1].name).toBe("gpt-4")
    
    // Set sort to release_asc
    result.setFilters({ releaseSort: "release_asc" })
    
    // Should sort models
    expect(result.filteredModels()[0].name).toBe("gpt-4")
    expect(result.filteredModels()[1].name).toBe("claude-3")
  })
})
