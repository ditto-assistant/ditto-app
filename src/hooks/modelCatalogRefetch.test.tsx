/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useGMModelsInfinite } from "./useGMModels"
import { useOpenRouterModelsInfinite } from "./useOpenRouterModels"
import { useProviderModelsInfinite } from "./useProviderModels"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "free-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))

const catalogKey = (prefix: string[]) => [
  ...prefix,
  "infinite",
  "free-user",
  50,
  true,
  "",
  "",
  false,
  "",
  "",
  "release_desc",
  "",
  "",
]

let client: QueryClient
beforeEach(() => {
  mocks.fetch.mockReset()
  mocks.fetch.mockResolvedValue({
    models: [{ id: "anthropic/claude-haiku-4.5" }],
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
})

// On plans without manual models these catalogs list only what the caller's
// own keys run, so a list cached before a key was added elsewhere (another
// tab, device, or the API) is wrong while it is still "fresh". Opening a
// picker must ask again, as the prompt catalog already does.
describe("key-narrowed model catalogs refetch on mount", () => {
  const cases = [
    {
      name: "OpenRouter",
      key: catalogKey(["openRouterModels"]),
      use: () => useOpenRouterModelsInfinite(50, () => true),
    },
    {
      name: "GM",
      key: catalogKey(["gmModels"]),
      use: () => useGMModelsInfinite(50, () => true),
    },
    {
      name: "Anthropic",
      key: catalogKey(["providerModels", "anthropic"]),
      use: () => useProviderModelsInfinite("anthropic", 50, () => true),
    },
  ]
  for (const c of cases) {
    it(`${c.name} replaces a fresh cached empty list`, async () => {
      client.setQueryData(c.key, { pages: [{ models: [] }], pageParams: [1] })
      const Harness = () => {
        c.use()
        return null
      }
      render(() => (
        <QueryClientProvider client={client}>
          <Harness />
        </QueryClientProvider>
      ))
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    })
  }
})
