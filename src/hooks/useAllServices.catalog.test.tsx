import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type OpenRouterModel,
  type OpenRouterModelFilterOptions,
  OpenRouterModelsResponseSchema,
} from "@/api/openRouterModels"
import { openRouterModelToLLMModel } from "@/lib/openrouter-models"
import { useAllServices, type UseAllServicesOptions } from "./useAllServices"

interface QueryState {
  data?: unknown
  isPending: boolean
  isLoading: boolean
  isError: boolean
  error?: unknown
  hasNextPage: boolean
  isFetchingNextPage: boolean
}

function makeQuery() {
  const [state, setState] = createSignal<QueryState>({
    isPending: true,
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
  })
  return {
    get data() {
      if (state().isPending) throw new Error("Read pending query data")
      return state().data
    },
    get isPending() {
      return state().isPending
    },
    get isLoading() {
      return state().isLoading
    },
    get isError() {
      return state().isError
    },
    get error() {
      return state().error
    },
    get hasNextPage() {
      return state().hasNextPage
    },
    get isFetchingNextPage() {
      return state().isFetchingNextPage
    },
    update: (patch: Partial<QueryState>) =>
      setState((previous) => ({ ...previous, ...patch })),
    refetch: vi.fn(),
    fetchNextPage: vi.fn(async () => undefined),
  }
}

const queries = vi.hoisted(
  () => new Map<string, ReturnType<typeof makeQuery>>()
)
const query = (name: string) => queries.get(name)!
const [authUID, setAuthUID] = createSignal<string | undefined>("catalog-user")

vi.mock("./useAuth", () => ({
  useAuth: () => ({ user: () => (authUID() ? { uid: authUID() } : null) }),
}))
vi.mock("./useKeyStorage", () => ({
  useUserKeyStorage: () => query("keys"),
}))
vi.mock("./useModelsV4", () => ({
  usePromptModelsInfinite: () => query("prompt"),
}))
vi.mock("./useOpenRouterModels", () => ({
  useOpenRouterModelsInfinite: () => query("openrouter"),
}))
vi.mock("./useGMModels", () => ({
  useGMModelsInfinite: () => query("gm"),
}))
vi.mock("./useProviderModels", () => ({
  useProviderModelsInfinite: (provider: string) => query(provider),
}))

const model = (id: string, inputModalities = ["text"]): OpenRouterModel => ({
  id,
  name: id.split("/").at(-1)!,
  pricing: { prompt: "0.000001", completion: "0.000002" },
  free: false,
  recommended: false,
  inputModalities,
})
const googleModel = model("google/Fallback Alpha")
const gmModel = model("gm/GM Image", ["text", "image"])
const fallbackPage = (models = [googleModel]) => ({
  pages: [{ items: models.map(openRouterModelToLLMModel) }],
})
const providerPage = (
  models: OpenRouterModel[],
  filterOptions?: Partial<OpenRouterModelFilterOptions>
) => ({
  pages: [
    OpenRouterModelsResponseSchema.parse({
      models,
      recommendedModelIds: [],
      filterOptions: {
        providers: [],
        flags: [],
        inputModalities: [],
        supportedParameters: [],
        ...filterOptions,
      },
    }),
  ],
})
const settle = (name: string, data: unknown) =>
  query(name).update({
    data,
    isPending: false,
    isLoading: false,
    isError: false,
  })
const fail = (name: string) =>
  query(name).update({
    isPending: false,
    isLoading: false,
    isError: true,
    error: new Error("Failed to fetch"),
  })

function renderServices(
  options: UseAllServicesOptions = {
    openRouterOnly: true,
    fallbackPromptCatalog: true,
  }
) {
  let services!: ReturnType<typeof useAllServices>
  function Harness() {
    services = useAllServices(options)
    return null
  }
  render(() => <Harness />)
  return services
}

beforeEach(() => {
  queries.clear()
  setAuthUID("catalog-user")
  for (const name of [
    "keys",
    "prompt",
    "openrouter",
    "gm",
    "openai",
    "anthropic",
    "chutes",
    "engy",
    "google-ai",
  ])
    queries.set(name, makeQuery())
  settle("keys", { keys: [] })
})
afterEach(cleanup)

describe("useAllServices active catalog sources", () => {
  it.each(["pending", "failed"])(
    "keeps OpenRouter fallback visible with retained GM and a %s provider",
    (status) => {
      settle("gm", providerPage([gmModel]))
      settle("prompt", fallbackPage())
      if (status === "failed") fail("openrouter")
      else query("openrouter").update({ isLoading: true })

      const services = renderServices()

      expect(
        services.filteredPromptModels().map((entry) => entry.name)
      ).toEqual([googleModel.id])
      expect(services.isLoadingPromptModels()).toBe(false)
      expect(services.isErrorPromptModels()).toBe(false)
      expect(services.filterOptions().providers).toEqual([
        { id: "google", label: "Google", count: 1 },
      ])
      expect(services.filterOptions().inputModalities).toEqual([
        { id: "text", label: "Text", count: 1 },
      ])
      expect(services.filterOptions().capabilities).toEqual([])
    }
  )

  it("pages the fallback being displayed, then follows a recovered provider", async () => {
    settle("gm", providerPage([gmModel]))
    settle("prompt", fallbackPage())
    query("prompt").update({ hasNextPage: true, isFetchingNextPage: true })
    fail("openrouter")
    const services = renderServices()
    const original = services.filteredPromptModels()[0]

    expect(services.hasNextPromptModels()).toBe(true)
    expect(services.isFetchingNextPromptModels()).toBe(true)
    await services.fetchNextPromptModels()
    expect(query("prompt").fetchNextPage).toHaveBeenCalledOnce()
    expect(query("openrouter").fetchNextPage).not.toHaveBeenCalled()
    expect(query("gm").fetchNextPage).not.toHaveBeenCalled()

    settle(
      "openrouter",
      providerPage([{ ...googleModel, name: "Updated Alpha" }])
    )
    query("openrouter").update({ hasNextPage: true })
    expect(services.filteredPromptModels()[0]).toBe(original)
    expect(original.displayName).toBe("Updated Alpha")
    expect(services.isFetchingNextPromptModels()).toBe(false)
    await services.fetchNextPromptModels()
    expect(query("openrouter").fetchNextPage).toHaveBeenCalledOnce()
    expect(query("prompt").fetchNextPage).toHaveBeenCalledOnce()
  })

  it("exposes a failed active catalog and retries both available sources", () => {
    settle("gm", providerPage([gmModel]))
    settle("prompt", fallbackPage([]))
    fail("openrouter")
    const services = renderServices()

    expect(services.filteredPromptModels()).toEqual([])
    expect(services.isLoadingPromptModels()).toBe(false)
    expect(services.isErrorPromptModels()).toBe(true)
    services.refetchPromptModels()
    expect(query("openrouter").refetch).toHaveBeenCalledOnce()
    expect(query("prompt").refetch).toHaveBeenCalledOnce()
    expect(query("gm").refetch).not.toHaveBeenCalled()
  })

  it("waits for a pending fallback after provider failure before showing an error", () => {
    fail("openrouter")
    query("prompt").update({ isLoading: true })
    const services = renderServices()
    expect(services.isLoadingPromptModels()).toBe(true)
    expect(services.isErrorPromptModels()).toBe(false)

    fail("prompt")
    expect(services.isLoadingPromptModels()).toBe(false)
    expect(services.isErrorPromptModels()).toBe(true)
  })

  it("does not use or retry the prompt catalog when fallback is disabled", () => {
    settle("prompt", fallbackPage())
    settle("gm", providerPage([gmModel]))
    fail("openrouter")
    const services = renderServices({ openRouterOnly: true })
    expect(services.filteredPromptModels()).toEqual([])
    expect(services.isErrorPromptModels()).toBe(true)
    services.refetchPromptModels()
    expect(query("openrouter").refetch).toHaveBeenCalledOnce()
    expect(query("prompt").refetch).not.toHaveBeenCalled()
  })

  it("keeps retained active rows through a failed background refresh", () => {
    settle("openrouter", providerPage([googleModel]))
    settle("prompt", fallbackPage([model("google/Other Fallback")]))
    const services = renderServices()
    const original = services.filteredPromptModels()[0]

    query("openrouter").update({ isPending: true, isLoading: true })
    expect(services.filteredPromptModels()[0]).toBe(original)
    expect(services.isLoadingPromptModels()).toBe(false)
    fail("openrouter")
    expect(services.filteredPromptModels()[0]).toBe(original)
    expect(services.isErrorPromptModels()).toBe(false)
  })

  it("keeps a successful empty provider response authoritative", () => {
    settle("prompt", fallbackPage())
    settle("openrouter", providerPage([]))
    const services = renderServices()
    expect(services.filteredPromptModels()).toEqual([])
    expect(services.isLoadingPromptModels()).toBe(false)
    expect(services.isErrorPromptModels()).toBe(false)

    fail("openrouter")
    expect(services.isErrorPromptModels()).toBe(true)
  })

  it("switches rows, filter counts and page requests with the active catalog", async () => {
    settle("prompt", fallbackPage())
    settle(
      "gm",
      providerPage([gmModel], {
        providers: [{ id: "gm", label: "GM", count: 50 }],
        inputModalities: [{ id: "image", label: "Image", count: 17 }],
      })
    )
    query("gm").update({ hasNextPage: true })
    fail("openrouter")
    const services = renderServices()
    const fallback = services.filteredPromptModels()[0]

    services.setPromptFilters({
      ...services.promptFilters(),
      catalogProvider: "gm",
    })
    expect(services.filteredPromptModels().map((entry) => entry.name)).toEqual([
      gmModel.id,
    ])
    expect(services.filterOptions().providers).toEqual([
      { id: "gm", label: "GM", count: 50 },
    ])
    expect(services.filterOptions().inputModalities).toContainEqual({
      id: "image",
      label: "Image",
      count: 17,
    })
    await services.fetchNextPromptModels()
    expect(query("gm").fetchNextPage).toHaveBeenCalledOnce()
    services.refetchPromptModels()
    expect(query("gm").refetch).toHaveBeenCalledOnce()
    expect(query("prompt").refetch).not.toHaveBeenCalled()

    services.setPromptFilters({
      ...services.promptFilters(),
      catalogProvider: "openrouter",
    })
    expect(services.filteredPromptModels()[0]).toBe(fallback)
    expect(services.filterOptions().providers).toEqual([
      { id: "google", label: "Google", count: 1 },
    ])
    expect(services.filterOptions().inputModalities).not.toContainEqual(
      expect.objectContaining({ id: "image" })
    )
  })

  it("preserves the merged catalog and filter behavior of non-only consumers", () => {
    settle("prompt", fallbackPage())
    settle("gm", providerPage([gmModel]))
    const services = renderServices({})
    expect(services.promptModels().map((entry) => entry.name)).toEqual([
      googleModel.id,
      gmModel.id,
    ])
    expect(services.filterOptions().providers.map((entry) => entry.id)).toEqual(
      ["gm", "google"]
    )
  })

  it("clears fallback and other retained models when the user changes", () => {
    settle("prompt", fallbackPage())
    settle("gm", providerPage([gmModel]))
    const services = renderServices()
    expect(services.filteredPromptModels()).toHaveLength(1)
    setAuthUID("other-user")
    expect(services.promptModels()).toEqual([])
    expect(services.filteredPromptModels()).toEqual([])
  })
})
