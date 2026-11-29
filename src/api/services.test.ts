import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  LLMModelSchema,
  PageParamsSchema,
  PaginatedResponseSchema,
} from "@/api/schemas/model"
import { getPromptModels } from "./services"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeLLMModel(
  overrides: Partial<z.infer<typeof LLMModelSchema>> = {}
): z.infer<typeof LLMModelSchema> {
  return {
    name: "gpt-4o" as z.infer<typeof LLMModelSchema>["name"],
    displayName: "GPT-4o",
    description: "A powerful language model",
    version: "2024-01",
    provider: "openai",
    modelFamily: "gpt-4",
    modelFamilyDisplayName: "GPT-4",
    modelFlavor: "standard",
    speedLevel: 8,
    intelligenceLevel: 9,
    creativityLevel: 7,
    staminaLevel: 8,
    characterClass: "wizard",
    personality: "analytical",
    specialAbility: "reasoning",
    strengths: "complex tasks",
    weaknesses: "speed",
    avatarStyle: "default",
    minimumTier: 0,
    supportsTools: true,
    isDateTagged: false,
    attachableImageCount: 5,
    costPerMillionInputTokens: 2.5,
    costPerMillionOutputTokens: 10,
    maxReasoningLevel: 0,
    ...overrides,
  }
}

function makePaginatedResponse(
  items: z.infer<typeof LLMModelSchema>[] | null = [makeLLMModel()],
  overrides: Record<string, unknown> = {}
) {
  return {
    items,
    page: 1,
    nextPage: 2,
    prevPage: 0,
    pageSize: 50,
    ...overrides,
  }
}

function makeModelsV4Response(models = [makeLLMModel()]) {
  return {
    families: [{ name: "GPT-4", provider: "openai", flavors: models }],
  }
}

function makePromptCatalogResponse(models = [makeLLMModel()]) {
  return { models, page: 1, nextPage: 0, prevPage: 0, pageSize: 50 }
}

// ============================================================================
// Schema Tests: PageParamsSchema
// ============================================================================

describe("PageParamsSchema", () => {
  it("parses valid params with page and pageSize", () => {
    const result = PageParamsSchema.parse({ page: 1, pageSize: 50 })
    expect(result.page).toBe(1)
    expect(result.pageSize).toBe(50)
  })

  it("applies default page when omitted", () => {
    const result = PageParamsSchema.parse({ pageSize: 25 })
    expect(result.page).toBe(0)
  })

  it("applies default pageSize when omitted", () => {
    const result = PageParamsSchema.parse({ page: 3 })
    expect(result.pageSize).toBe(10)
  })

  it("applies all defaults for empty object", () => {
    const result = PageParamsSchema.parse({})
    expect(result.page).toBe(0)
    expect(result.pageSize).toBe(10)
  })

  it("accepts page 0", () => {
    const result = PageParamsSchema.parse({ page: 0 })
    expect(result.page).toBe(0)
  })

  it("accepts large page numbers", () => {
    const result = PageParamsSchema.parse({ page: 9999, pageSize: 100 })
    expect(result.page).toBe(9999)
    expect(result.pageSize).toBe(100)
  })

  it("rejects string page", () => {
    const result = PageParamsSchema.safeParse({ page: "1" })
    expect(result.success).toBe(false)
  })

  it("rejects string pageSize", () => {
    const result = PageParamsSchema.safeParse({ pageSize: "50" })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = PageParamsSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = PageParamsSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: PaginatedResponseSchema (with LLMModelSchema)
// ============================================================================

describe("PaginatedResponseSchema(LLMModelSchema)", () => {
  const Schema = PaginatedResponseSchema(LLMModelSchema)

  it("parses a valid paginated response with items", () => {
    const response = makePaginatedResponse()
    const result = Schema.parse(response)
    expect(result.items).toHaveLength(1)
    expect(result.page).toBe(1)
    expect(result.nextPage).toBe(2)
    expect(result.pageSize).toBe(50)
  })

  it("parses a response with null items", () => {
    const response = makePaginatedResponse(null)
    const result = Schema.parse(response)
    expect(result.items).toBeNull()
  })

  it("parses a response with empty items array", () => {
    const response = makePaginatedResponse([])
    const result = Schema.parse(response)
    expect(result.items).toEqual([])
  })

  it("parses a response with multiple items", () => {
    const items = [
      makeLLMModel({
        name: "gpt-4o" as z.infer<typeof LLMModelSchema>["name"],
      }),
      makeLLMModel({
        name: "claude-3" as z.infer<typeof LLMModelSchema>["name"],
      }),
    ]
    const response = makePaginatedResponse(items)
    const result = Schema.parse(response)
    expect(result.items).toHaveLength(2)
  })

  it("parses a response with optional prevPage", () => {
    const response = makePaginatedResponse([makeLLMModel()], {
      prevPage: undefined,
    })
    // Remove prevPage entirely
    const { prevPage: _, ...noPrev } = response
    const result = Schema.parse(noPrev)
    expect(result.prevPage).toBeUndefined()
  })

  it("rejects missing required field: page", () => {
    const { page: _, ...response } = makePaginatedResponse()
    const result = Schema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: nextPage", () => {
    const { nextPage: _, ...response } = makePaginatedResponse()
    const result = Schema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: pageSize", () => {
    const { pageSize: _, ...response } = makePaginatedResponse()
    const result = Schema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for items (string instead of array)", () => {
    const response = { ...makePaginatedResponse(), items: "not-an-array" }
    const result = Schema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for page (string instead of number)", () => {
    const response = { ...makePaginatedResponse(), page: "1" }
    const result = Schema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = Schema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = Schema.safeParse({})
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: LLMModelSchema
// ============================================================================

describe("LLMModelSchema", () => {
  it("parses a valid LLM model", () => {
    const model = makeLLMModel()
    const result = LLMModelSchema.parse(model)
    expect(result.name).toBe("gpt-4o")
    expect(result.supportsTools).toBe(true)
  })

  it("applies default minimumTier when omitted", () => {
    const { minimumTier: _, ...model } = makeLLMModel()
    const result = LLMModelSchema.parse(model)
    expect(result.minimumTier).toBe(0)
  })

  it("accepts optional isDisabled field", () => {
    const model = makeLLMModel({ isDisabled: true })
    const result = LLMModelSchema.parse(model)
    expect(result.isDisabled).toBe(true)
  })

  it("allows isDisabled to be omitted", () => {
    const model = makeLLMModel()
    const result = LLMModelSchema.parse(model)
    expect(result.isDisabled).toBeUndefined()
  })

  it("rejects missing required field: name", () => {
    const { name: _, ...model } = makeLLMModel()
    const result = LLMModelSchema.safeParse(model)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: supportsTools", () => {
    const { supportsTools: _, ...model } = makeLLMModel()
    const result = LLMModelSchema.safeParse(model)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: costPerMillionInputTokens", () => {
    const { costPerMillionInputTokens: _, ...model } = makeLLMModel()
    const result = LLMModelSchema.safeParse(model)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for supportsTools (string instead of boolean)", () => {
    const result = LLMModelSchema.safeParse({
      ...makeLLMModel(),
      supportsTools: "true",
    })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for speedLevel (string instead of number)", () => {
    const result = LLMModelSchema.safeParse({
      ...makeLLMModel(),
      speedLevel: "fast",
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = LLMModelSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = LLMModelSchema.safeParse({})
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // getPromptModels
  // --------------------------------------------------------------------------

  describe("getPromptModels", () => {
    it("returns a paginated response from the v5 model catalog", async () => {
      const model = makeLLMModel()
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse([model]),
      })

      const result = await getPromptModels()
      expect(result).toEqual({
        ok: {
          items: [model],
          page: 1,
          nextPage: 0,
          prevPage: 0,
          pageSize: 50,
        },
      })
    })

    it("calls fetchDittoAPI with the v5 catalog endpoint", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      await getPromptModels()

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe(
        "/api/v5/models/prompt-catalog?page=1&pageSize=50&includeLegacy=false&sort=release_desc"
      )
    })

    it("requests custom page and pageSize from the v5 catalog", async () => {
      const models = Array.from({ length: 60 }, (_, index) =>
        makeLLMModel({ name: `model-${index}` })
      )
      mockFetchDittoAPI.mockResolvedValue({
        ok: {
          ...makePromptCatalogResponse(models.slice(50, 60)),
          page: 3,
          pageSize: 25,
        },
      })

      const result = await getPromptModels({ page: 3, pageSize: 25 })

      expect(result.ok?.items?.map((model) => model.name)).toEqual(
        models.slice(50, 60).map((model) => model.name)
      )
      expect(result.ok?.page).toBe(3)
      expect(result.ok?.pageSize).toBe(25)
      expect(result.ok?.nextPage).toBe(0)
      expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt-catalog?page=3&pageSize=25&includeLegacy=false&sort=release_desc"
      )
    })

    it("can request legacy models from the v5 catalog", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      await getPromptModels({ page: 1, pageSize: 50, includeLegacy: true })

      expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt-catalog?page=1&pageSize=50&includeLegacy=true&sort=release_desc"
      )
    })

    it("normalizes page 0 to page 1", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      await getPromptModels({ page: 0, pageSize: 10 })

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe(
        "/api/v5/models/prompt-catalog?page=1&pageSize=10&includeLegacy=false&sort=release_desc"
      )
    })

    it("passes the v5 models schema", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      await getPromptModels()

      const [, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(schema).toBeDefined()
      const valid = makePromptCatalogResponse()
      expect(schema.parse(valid)).toEqual(valid)
    })

    it("does not pass method or body options (uses GET default)", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      await getPromptModels()

      // fetchDittoAPI defaults to GET if no options provided
      const args = mockFetchDittoAPI.mock.calls[0]
      expect(args.length).toBe(2) // url and schema only, no options
    })

    it("returns error result from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

      const result = await getPromptModels()
      expect(result).toEqual({ err: "Network error" })
    })

    it("returns 401 error from fetchDittoAPI", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "User not logged in" })

      const result = await getPromptModels()
      expect(result).toEqual({ err: "User not logged in" })
    })

    it("validates page params via PageParamsSchema before calling API", async () => {
      // The function uses PageParamsSchema.parse(), which rejects on invalid input.
      await expect(
        getPromptModels({ page: "invalid" as unknown as number, pageSize: 10 })
      ).rejects.toThrow()
    })

    it("applies PageParamsSchema defaults for partial params", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      // When only page is provided, pageSize defaults to 10 via schema
      await getPromptModels({ page: 5 } as Parameters<
        typeof getPromptModels
      >[0])

      expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt-catalog?page=5&pageSize=10&includeLegacy=false&sort=release_desc"
      )
    })

    it("handles large page numbers", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: makePromptCatalogResponse(),
      })

      await getPromptModels({ page: 999, pageSize: 100 })

      expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt-catalog?page=999&pageSize=100&includeLegacy=false&sort=release_desc"
      )
    })

    it("falls back to the v4 catalog when the v5 catalog is unavailable", async () => {
      const model = makeLLMModel()
      mockFetchDittoAPI
        .mockResolvedValueOnce({ err: "not deployed" })
        .mockResolvedValueOnce({ ok: makeModelsV4Response([model]) })

      const result = await getPromptModels()

      expect(result.ok?.items).toEqual([model])
      expect(mockFetchDittoAPI).toHaveBeenCalledTimes(2)
      expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt-catalog?page=1&pageSize=50&includeLegacy=false&sort=release_desc"
      )
      expect(mockFetchDittoAPI.mock.calls[1][0]).toBe("/api/v4/models")
    })

    it("filters non-TEE models before collapsing providers and paginating on the v4 fallback when teeOnly is true", async () => {
      const olderTee = makeLLMModel({
        name: "gm/glm-5.3-flash-tee",
        provider: "gm",
        tee: true,
        releaseTimestamp: 100,
      })
      const newerNonTee = makeLLMModel({
        name: "gm/claude-haiku-5-5",
        provider: "gm",
        tee: false,
        releaseTimestamp: 200,
      })
      mockFetchDittoAPI
        .mockResolvedValueOnce({ err: "not deployed" })
        .mockResolvedValueOnce({
          ok: makeModelsV4Response([newerNonTee, olderTee]),
        })

      const result = await getPromptModels({
        page: 1,
        pageSize: 1,
        teeOnly: true,
      })

      expect(result.ok?.items).toEqual([olderTee])
      expect(result.ok?.nextPage).toBe(0)
      expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
        "/api/v5/models/prompt-catalog?page=1&pageSize=1&includeLegacy=false&sort=release_desc&tee=true"
      )
    })
  })
})
