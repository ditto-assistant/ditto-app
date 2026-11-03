import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AccessibleKnowledgeGraphsContext,
  useAccessibleKnowledgeGraphs,
  useSelectedKgWritable,
} from "./useAccessibleKnowledgeGraphs"

const mocks = vi.hoisted(() => ({
  query: undefined as unknown,
  useQuery: vi.fn(),
  alias: (() => "team") as () => string,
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
