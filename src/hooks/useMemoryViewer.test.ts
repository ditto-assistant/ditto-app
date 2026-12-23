import { beforeEach, describe, expect, it, vi } from "vitest"
import { useMemoryViewer } from "./useMemoryViewer"

const auth = { currentUser: { uid: "a" } }
let graph: string | undefined = ""
let alias = "main"
vi.mock("@/hooks/activeGraphParam", () => ({ activeGraphAlias: () => alias }))
const open = vi.fn()
const readSource = vi.fn()
const readRecalled = vi.fn()
vi.mock("@/lib/firebase", () => ({ getActiveAuth: () => auth }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => graph,
}))
vi.mock("@/hooks/useMemoryNodeViewer", () => ({
  setPendingMemory: (item: unknown) => open(item),
}))
vi.mock("@/api/getSingleMemory", () => ({
  fetchMemoryByPairID: (id: string, kg?: string) => readRecalled(id, kg),
  fetchMemoryBySourcePairID: (id: string) => readSource(id),
}))

describe("memory viewer isolation", () => {
  beforeEach(() => {
    auth.currentUser = { uid: "a" }
    graph = ""
    alias = "main"
    vi.clearAllMocks()
  })
  it("opens a source while its Space resolves, but never reads a pair from an unresolved Space", async () => {
    graph = undefined
    alias = "workspace"
    const viewer = useMemoryViewer()
    await viewer.viewMemory("unresolved")
    expect(readRecalled).not.toHaveBeenCalled()
    readSource.mockResolvedValueOnce({ id: "ready" })
    const pending = viewer.viewMemoryBySourcePairID("resolving")
    graph = "kg1"
    await pending
    expect(open).toHaveBeenCalledWith({ id: "ready" })
  })
  it("rejects a source when the unresolved Space changes", async () => {
    graph = undefined
    alias = "first"
    const viewer = useMemoryViewer()
    readSource.mockResolvedValueOnce({ id: "previous" })
    const pending = viewer.viewMemoryBySourcePairID("loading")
    alias = "second"
    await pending
    expect(readSource).toHaveBeenCalledWith("loading")
    expect(open).not.toHaveBeenCalled()
  })
  it.each(["source", "recall"] as const)(
    "reuses a %s memory only within its account and Space",
    async (route) => {
      const viewer = useMemoryViewer()
      const view =
        route === "source" ? viewer.viewMemoryBySourcePairID : viewer.viewMemory
      const fetch = route === "source" ? readSource : readRecalled
      fetch
        .mockResolvedValueOnce({ id: "one" })
        .mockResolvedValueOnce({ id: "two" })
        .mockResolvedValueOnce({ id: "three" })
      await view("pair")
      await view("pair")
      expect(fetch).toHaveBeenCalledTimes(1)
      auth.currentUser = { uid: "b" }
      await view("pair")
      expect(open).toHaveBeenLastCalledWith({ id: "two" })
      graph = "another"
      await view("pair")
      expect(open).toHaveBeenLastCalledWith({ id: "three" })
      if (route === "recall") {
        expect(fetch).toHaveBeenNthCalledWith(1, "pair", "")
        expect(fetch).toHaveBeenLastCalledWith("pair", "another")
      }
    }
  )
  it.each(["source", "recall"] as const)(
    "discards a %s response when the signed-in account changes",
    async (route) => {
      const viewer = useMemoryViewer()
      const view =
        route === "source" ? viewer.viewMemoryBySourcePairID : viewer.viewMemory
      const fetch = route === "source" ? readSource : readRecalled
      fetch.mockResolvedValueOnce({ id: "stale" })
      const pending = view("pending")
      auth.currentUser = { uid: "b" }
      await pending
      expect(open).not.toHaveBeenCalled()
    }
  )
})
