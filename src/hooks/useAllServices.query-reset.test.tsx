/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, flush, For, Loading, onSettled } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import { useAllServices } from "./useAllServices"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve } satisfies Deferred<T>
}

const state = vi.hoisted(() => ({
  pending: new Map<string, Deferred<unknown>>(),
  payloads: new Map<string, unknown>(),
}))
const [authUID, setAuthUID] = createSignal<string | undefined>("services-user")

function realQuery(name: string) {
  const query = useQuery(() => ({
    queryKey: ["services-reset-test", name, authUID()],
    queryFn: () =>
      state.pending.get(name)?.promise ??
      Promise.resolve(state.payloads.get(name)),
    retry: false,
  }))
  return new Proxy(query, {
    get(target, prop, receiver) {
      if (prop === "hasNextPage" || prop === "isFetchingNextPage") return false
      if (prop === "fetchNextPage") return async () => undefined
      return Reflect.get(target, prop, receiver)
    },
  })
}

vi.mock("./useAuth", () => ({
  useAuth: () => ({ user: () => (authUID() ? { uid: authUID() } : null) }),
}))
vi.mock("./useKeyStorage", () => ({
  useUserKeyStorage: () => realQuery("keys"),
}))
vi.mock("./useModelsV4", () => ({
  usePromptModelsInfinite: () => realQuery("prompt"),
}))
vi.mock("./useOpenRouterModels", () => ({
  useOpenRouterModelsInfinite: () => realQuery("openrouter"),
}))
vi.mock("./useGMModels", () => ({
  useGMModelsInfinite: () => realQuery("gm"),
}))
vi.mock("./useProviderModels", () => ({
  useProviderModelsInfinite: (provider: string) => realQuery(provider),
}))

const model = (name: string, displayName: string, provider: string) => ({
  id: name,
  name: displayName,
  pricing: { prompt: "0.000001", completion: "0.000002" },
  supportedParameters: ["tools"],
  displayName,
  provider,
  catalogProvider: provider,
  free: false,
  recommended: false,
  supportsTools: true,
  contextLength: 128000,
  inputTokenCost: 1,
  outputTokenCost: 2,
})
const filterOptions = {
  providers: [],
  flags: [],
  supportedParameters: [],
  inputModalities: [],
}
const page = (models: unknown[]) => ({
  pages: [
    OpenRouterModelsResponseSchema.parse({
      models,
      filterOptions,
      recommendedModelIds: [],
    }),
  ],
})

function seed(openRouterName = "OpenRouter Alpha") {
  state.payloads.set("keys", { keys: [] })
  state.payloads.set("prompt", { pages: [{ items: [] }] })
  state.payloads.set(
    "openrouter",
    page([model("openrouter/alpha", openRouterName, "openrouter")])
  )
  state.payloads.set(
    "openai",
    page([model("gpt-direct", "GPT Direct", "openai")])
  )
  for (const provider of ["gm", "anthropic", "chutes", "engy", "google-ai"])
    state.payloads.set(provider, page([]))
}

beforeEach(() => {
  state.pending.clear()
  state.payloads.clear()
  setAuthUID("services-user")
  seed()
})
let client: QueryClient
afterEach(() => {
  cleanup()
  client?.clear()
})

describe("useAllServices query resets", () => {
  it.each([
    ["merged", "openrouter"],
    ["merged", "openai"],
    ["catalog-only", "openrouter"],
    ["catalog-only", "openai"],
  ] as const)(
    "retains stable %s %s rows through real resets and fresh metadata",
    async (mode, catalog) => {
      const name = catalog === "openrouter" ? "OpenRouter Alpha" : "GPT Direct"
      const id = catalog === "openrouter" ? "openrouter/alpha" : "gpt-direct"
      client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      let services!: ReturnType<typeof useAllServices>
      const Harness = () => {
        services = useAllServices({
          openRouterOnly: mode === "catalog-only",
          fallbackPromptCatalog: mode === "catalog-only",
        })
        onSettled(() => {
          services.setPromptFilters({
            ...services.promptFilters(),
            search: "alpha",
            catalogProvider: catalog,
          })
        })
        return (
          <For each={services.filteredPromptModels()}>
            {(entry) => <button>{entry.displayName}</button>}
          </For>
        )
      }
      render(() => (
        <QueryClientProvider client={client}>
          <Loading fallback={<p data-testid="parent-fallback">Loading</p>}>
            <Harness />
          </Loading>
        </QueryClientProvider>
      ))

      const row = await screen.findByRole("button", { name })
      row.focus()
      const pending = deferred<unknown>()
      state.pending.set(catalog, pending)
      const request = client.resetQueries({
        queryKey: ["services-reset-test", catalog, "services-user"],
        exact: true,
      })
      await waitFor(() =>
        expect(
          client.getQueryState([
            "services-reset-test",
            catalog,
            "services-user",
          ])
        ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
      )
      expect(screen.queryByTestId("parent-fallback")).toBeNull()
      expect(screen.getByRole("button", { name })).toBe(row)
      expect(document.activeElement).toBe(row)
      expect(services.promptFilters().search).toBe("alpha")

      pending.resolve(page([model(id, name + " Updated", catalog)]))
      await request
      await waitFor(() =>
        expect(screen.getByRole("button", { name: name + " Updated" })).toBe(
          row
        )
      )
      expect(document.activeElement).toBe(row)

      state.pending.delete(catalog)
      state.payloads.set(catalog, page([]))
      await client.resetQueries({
        queryKey: ["services-reset-test", catalog, "services-user"],
        exact: true,
      })
      await waitFor(() => expect(services.filteredPromptModels()).toEqual([]))

      setAuthUID("other-user")
      flush()
      expect(services.promptModels()).toEqual([])
    }
  )

  it("publishes identical catalog data for the new account after an account switch settles", async () => {
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let services!: ReturnType<typeof useAllServices>
    const Harness = () => {
      services = useAllServices({
        openRouterOnly: true,
        fallbackPromptCatalog: true,
      })
      return (
        <For each={services.filteredPromptModels()}>
          {(entry) => <button>{entry.displayName}</button>}
        </For>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="parent-fallback">Loading</p>}>
          <Harness />
        </Loading>
      </QueryClientProvider>
    ))

    await screen.findByRole("button", { name: "OpenRouter Alpha" })

    // Switch to a second account whose query is initially pending, then settles
    // with the exact same model catalog payload as the first account.
    const nextPending = deferred<unknown>()
    state.pending.set("openrouter", nextPending)
    setAuthUID("other-user")
    flush()
    expect(services.promptModels()).toEqual([])

    nextPending.resolve(
      page([model("openrouter/alpha", "OpenRouter Alpha", "openrouter")])
    )
    await screen.findByRole("button", { name: "OpenRouter Alpha" })
    expect(services.filteredPromptModels().map((m) => m.displayName)).toEqual([
      "OpenRouter Alpha",
    ])
  })
})
