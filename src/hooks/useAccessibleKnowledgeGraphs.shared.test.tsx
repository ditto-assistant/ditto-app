import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AccessibleKnowledgeGraphsContext,
  useAccessibleKnowledgeGraphs,
  useFeedAccessibleKnowledgeGraphs,
  useSelectedKgWritable,
} from "./useAccessibleKnowledgeGraphs"

const mocks = vi.hoisted(() => ({
  query: undefined as unknown,
  useQuery: vi.fn(),
  alias: (() => "team") as () => string,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => mocks.useQuery(),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.alias(),
  graphAliasMatches: (a: string, b: string) => a === b,
}))

describe("shared accessible graph observer", () => {
  beforeEach(() => mocks.useQuery.mockReset())

  it("shares one live observer and updates every consumer when access changes", async () => {
    const [writable, setWritable] = createSignal(true)
    const [pending, setPending] = createSignal(false)
    const [alias, setAlias] = createSignal("team")
    mocks.alias = alias
    mocks.query = {
      get isPending() {
        return pending()
      },
      get isSuccess() {
        return !pending()
      },
      isRefetchError: false,
      get data() {
        return { knowledgeGraphs: [{ alias: "team", canWrite: writable() }] }
      },
    }
    mocks.useQuery.mockReturnValue(mocks.query)

    const Consumer = () => {
      const canWrite = useSelectedKgWritable()
      return <span>{canWrite() ? "write" : "read-only"}</span>
    }
    const Feed = () => {
      const query = useAccessibleKnowledgeGraphs()
      return (
        <AccessibleKnowledgeGraphsContext value={query}>
          <Consumer />
          <Consumer />
        </AccessibleKnowledgeGraphsContext>
      )
    }
    const view = render(() => <Feed />)
    expect(mocks.useQuery).toHaveBeenCalledTimes(1)
    expect(view.container.textContent).toBe("writewrite")
    setWritable(false)
    await flush()
    expect(view.container.textContent).toBe("read-onlyread-only")
    setWritable(true)
    setAlias("other")
    await flush()
    expect(view.container.textContent).toBe("read-onlyread-only")
    setAlias("team")
    setPending(true)
    await flush()
    expect(view.container.textContent).toBe("read-onlyread-only")
    setPending(false)
    await flush()
    expect(view.container.textContent).toBe("writewrite")
  })

  it("mounts new feed actions during an access poll and applies a downgrade", async () => {
    const client = new QueryClient()
    const key = ["accessibleKnowledgeGraphs", "reader"]
    const answer = (canWrite: boolean) => ({
      knowledgeGraphs: [{ alias: "team", canWrite }],
    })
    client.setQueryData(key, answer(true))
    mocks.alias = () => "team"
    mocks.useQuery.mockReturnValue({
      isPending: false,
      isSuccess: true,
      fetchStatus: "fetching",
      get data() {
        throw new Error("observer read during poll")
      },
    })
    const Action = () => {
      const write = useSelectedKgWritable()
      return <span>{write() ? "write" : "read-only"}</span>
    }
    const Feed = () => {
      const graphs = useFeedAccessibleKnowledgeGraphs()
      return (
        <AccessibleKnowledgeGraphsContext value={graphs}>
          <Action />
          <Action />
        </AccessibleKnowledgeGraphsContext>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Feed />
      </QueryClientProvider>
    ))
    expect(view.container.textContent).toBe("writewrite")
    expect(mocks.useQuery).toHaveBeenCalledTimes(1)
    client.setQueryData(key, answer(false))
    await vi.waitFor(() =>
      expect(view.container.textContent).toBe("read-onlyread-only")
    )
  })

  it("creates independent observers outside a shared feed", () => {
    mocks.useQuery.mockReturnValue({})
    const Consumer = () => {
      useAccessibleKnowledgeGraphs()
      return null
    }
    render(() => (
      <>
        <Consumer />
        <Consumer />
      </>
    ))
    expect(mocks.useQuery).toHaveBeenCalledTimes(2)
  })
})
