import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemo, createSignal, Errored, Loading, Show } from "solid-js"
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

  it("does not hold a space-switch transition inside <Loading> while access refetches", async () => {
    client = new QueryClient()
    client.setQueryData(
      ["accessibleKnowledgeGraphs", "user-1"],
      { knowledgeGraphs: [main(true)] },
      { updatedAt: 1 }
    )
    const [space, setSpace] = createSignal<"space" | "personal">("space")
    const [senderVersion, setSenderVersion] = createSignal(0)
    const caught: unknown[] = []

    const Feed = () => {
      const writable = useSelectedKgWritable()
      const departing = createMemo(() =>
        space() === "space" ? { label: "Source Checker" } : undefined
      )
      return (
        <Errored
          fallback={(error) => {
            caught.push(error())
            return <p>Crashed</p>
          }}
        >
          <Loading fallback={<p>Suspended</p>}>
            <Show when={departing()}>
              {(row) => <p>{`${senderVersion()}:${row().label}`}</p>}
            </Show>
            <p data-testid="space-state">{`${space()}:${writable()}`}</p>
          </Loading>
        </Errored>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Feed />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(fetches.resolvers.length).toBe(1))
    fetches.resolvers[0]({ knowledgeGraphs: [main(true)] })
    await Promise.resolve()
    flush()
    expect(screen.getByTestId("space-state").textContent).toBe("space:true")

    // Trigger an overlapping access poll/invalidation and switch spaces in the
    // same flush, as happens when the 15 s poll or >10 s mount refresh overlaps
    // a space switch.
    void client.invalidateQueries({
      queryKey: ["accessibleKnowledgeGraphs", "user-1"],
    })
    setSpace("personal")
    flush()

    // The switch must commit immediately instead of holding <Loading> on the
    // departing space until the access refetch resolves.
    expect(screen.getByTestId("space-state").textContent).toBe("personal:true")
    expect(screen.queryByText("0:Source Checker")).toBeNull()

    setSenderVersion(1)
    flush()
    expect(caught).toEqual([])

    await waitFor(() => expect(fetches.resolvers.length).toBe(2))
    fetches.resolvers[1]({ knowledgeGraphs: [main(false)] })
    expect(await screen.findByText("personal:false")).toBeTruthy()
    expect(caught).toEqual([])
  })
})
