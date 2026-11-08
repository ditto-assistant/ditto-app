import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAllServices } from "./useAllServices"

const mocks = vi.hoisted(() => {
  const state = {
    data: undefined as unknown,
    isLoading: false,
    isPending: true,
    isError: false,
    throwOnDataRead: false,
  }

  const makeQuery = () => ({
    get data() {
      if (state.throwOnDataRead) {
        throw new Error("pending data read")
      }
      return state.data
    },
    get isLoading() {
      return state.isLoading
    },
    get isPending() {
      return state.isPending
    },
    get isError() {
      return state.isError
    },
    hasNextPage: false,
    isFetchingNextPage: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(async () => undefined),
  })

  return {
    state,
    keyStorageQuery: makeQuery(),
    promptModelsQuery: makeQuery(),
    openRouterModelsQuery: makeQuery(),
    gmModelsQuery: makeQuery(),
    openAIModelsQuery: makeQuery(),
    anthropicModelsQuery: makeQuery(),
    chutesModelsQuery: makeQuery(),
    engyModelsQuery: makeQuery(),
    instantModelsQuery: makeQuery(),
    googleAIModelsQuery: makeQuery(),
  }
})

vi.mock("./useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "services-user" }) }),
}))

vi.mock("./useKeyStorage", () => ({
  useUserKeyStorage: () => mocks.keyStorageQuery,
}))

vi.mock("./useModelsV4", () => ({
  usePromptModelsInfinite: () => mocks.promptModelsQuery,
}))

vi.mock("./useOpenRouterModels", () => ({
  useOpenRouterModelsInfinite: () => mocks.openRouterModelsQuery,
}))

vi.mock("./useGMModels", () => ({
  useGMModelsInfinite: () => mocks.gmModelsQuery,
}))

vi.mock("./useProviderModels", () => ({
  useProviderModelsInfinite: (provider: string) => {
    switch (provider) {
      case "openai":
        return mocks.openAIModelsQuery
      case "anthropic":
        return mocks.anthropicModelsQuery
      case "chutes":
        return mocks.chutesModelsQuery
      case "engy":
        return mocks.engyModelsQuery
      case "instant":
        return mocks.instantModelsQuery
      case "google-ai":
        return mocks.googleAIModelsQuery
      default:
        throw new Error(`Unexpected provider ${provider}`)
    }
  },
}))

describe("useAllServices", () => {
  beforeEach(() => {
    mocks.state.data = undefined
    mocks.state.isLoading = false
    mocks.state.isPending = true
    mocks.state.isError = false
    mocks.state.throwOnDataRead = false
  })

  afterEach(() => {
    cleanup()
  })

  function renderServices() {
    let services!: ReturnType<typeof useAllServices>

    const Harness = () => {
      services = useAllServices()
      return null
    }

    render(() => <Harness />)

    return () => services
  }

  it("returns empty model defaults without reading idle-pending query data", () => {
    mocks.state.throwOnDataRead = true

    const services = renderServices()

    expect(services().promptModels()).toEqual([])
    expect(services().filteredPromptModels()).toEqual([])
    expect(services().groupedPromptModels()).toEqual({})
    expect(services().filterOptions()).toEqual({
      providers: [],
      capabilities: [],
      inputModalities: [{ id: "text", label: "Text", count: 0 }],
    })
    expect(services().isLoadingPromptModels()).toBe(false)
    expect(services().isErrorPromptModels()).toBe(false)
  })
})
