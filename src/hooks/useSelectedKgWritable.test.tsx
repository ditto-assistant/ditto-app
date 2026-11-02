import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { useSelectedKgWritable } from "./useAccessibleKnowledgeGraphs"

const main = (canWrite: boolean): AccessibleKnowledgeGraph => ({
  alias: "main",
  kgID: "",
  isMain: true,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: canWrite ? "owner" : "viewer",
  canRead: true,
  canWrite,
  name: "Main",
  owned: true,
})

const fetches = vi.hoisted(() => ({
  resolvers: [] as Array<(value: unknown) => void>,
}))

// Keep the real Solid Query resource and observer lifecycle, with the hook's
// own mount behaviour: every mount refetches (`refetchOnMount: "always"`).
vi.mock("@/lib/useDittoQuery", async () => {
  const { useQuery } = await import("@tanstack/solid-query")
  return {
    useDittoQuery: () =>
      useQuery(() => ({
        queryKey: ["accessibleKnowledgeGraphs", "user-1"],
        queryFn: () =>
          new Promise((resolve) => {
            fetches.resolvers.push(resolve)
          }),
        staleTime: 0,
        refetchOnMount: "always",
        retry: false,
      })),
  }
})
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let client: QueryClient
afterEach(() => {
  cleanup()
  client.clear()
  fetches.resolvers = []
})

describe("useSelectedKgWritable", () => {
  it("does not suspend its boundary while a row mounted over cached access refetches it", async () => {
    client = new QueryClient()
    client.setQueryData(
      ["accessibleKnowledgeGraphs", "user-1"],
      { knowledgeGraphs: [main(true)] },
      { updatedAt: 1 }
    )
    let fallbacks = 0
    const Fallback = () => {
      fallbacks += 1
      return <p>Suspended</p>
    }
    // What a chat row's actions do: mount while the list is cached, which
    // starts the mount refetch, then read the answer during render.
    const Row = () => {
      const writable = useSelectedKgWritable()
      return <p>{writable() ? "writable" : "read-only"}</p>
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<Fallback />}>
          <Row />
        </Loading>
      </QueryClientProvider>
    ))
    const row = screen.getByText("writable")
    await waitFor(() => expect(fetches.resolvers.length).toBe(1))

    fetches.resolvers[0]({ knowledgeGraphs: [main(false)] })

    flush()
    expect(await screen.findByText("read-only")).toBe(row)
    flush()
    expect(fallbacks).toBe(0)
  })
})
