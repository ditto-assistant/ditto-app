import { beforeEach, describe, expect, it, vi } from "vitest"
import { useMemoryViewer } from "./useMemoryViewer"

const auth = { currentUser: { uid: "a" } }
let graph = ""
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
    vi.clearAllMocks()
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
