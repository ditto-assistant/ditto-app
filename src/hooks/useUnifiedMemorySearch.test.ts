import { flush } from "solid-js"
import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/api/memories"
import { useUnifiedMemorySearch } from "./useUnifiedMemorySearch"

const mocks = vi.hoisted(() => ({
  graph: "",
  searchSubjects: vi.fn(),
  linked: vi.fn(),
  searchMemories: vi.fn(),
  details: vi.fn(),
  memoryById: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "search-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.graph,
}))
vi.mock("@/api/kg", () => ({
  searchSubjects: mocks.searchSubjects,
  getPairIdsBySubjectId: mocks.linked,
  getComprehensivePairDetails: mocks.details,
}))
vi.mock("@/api/memories", () => ({
  searchMemoriesWithDetails: mocks.searchMemories,
  getMemoryById: mocks.memoryById,
}))

const memory: Memory = {
  id: "old-memory",
  timestamp: new Date("2026-09-19T12:00:00Z"),
  input: [{ type: "text", content: "Old query result" }],
  output: [],
}

describe("useUnifiedMemorySearch", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.graph = ""
    mocks.searchSubjects.mockResolvedValue({ ok: { results: [] } })
  })

  it("reports a subject API error alongside a rejected memory search", async () => {
    mocks.searchSubjects.mockResolvedValue({ err: new Error("Offline") })
    mocks.searchMemories.mockRejectedValue(new Error("Offline"))
    const { result } = renderHook(useUnifiedMemorySearch)
    await result.search("Research")
    flush()
    expect(result.error).toBe("Search failed. Please try again.")
  })

  it("keeps memory matches when the subject API returns an error", async () => {
    mocks.searchSubjects.mockResolvedValue({ err: new Error("Offline") })
    mocks.searchMemories.mockResolvedValue({ memories: [memory], details: {} })
    const { result } = renderHook(useUnifiedMemorySearch)
    await result.search("Research")
    flush()
    expect(result.error).toBeNull()
    expect(result.memories).toEqual([{ ...memory, kgID: "" }])
  })

  it("says which Space each memory was found in", async () => {
    mocks.graph = "app_team_owner"
    mocks.searchMemories.mockResolvedValue({ memories: [memory], details: {} })
    const { result } = renderHook(useUnifiedMemorySearch)
    await result.search("Research")
    flush()
    expect(result.memories[0]?.kgID).toBe("app_team_owner")
  })

  it("accepts an empty subject response when memory search fails", async () => {
    mocks.searchMemories.mockRejectedValue(new Error("Offline"))
    const { result } = renderHook(useUnifiedMemorySearch)
    await result.search("Research")
    flush()
    expect(result.error).toBeNull()
  })

  it("shows each answer as it arrives and keeps those rows when more follow", async () => {
    const deferred = <T>() => {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((done) => (resolve = done))
      return { promise, resolve }
    }
    const settle = async () => {
      await new Promise((done) => setTimeout(done))
      flush()
    }
    const subjects = deferred<unknown>()
    const direct = deferred<unknown>()
    const linked = deferred<unknown>()
    const linkedText = deferred<unknown>()
    mocks.searchSubjects.mockReturnValue(subjects.promise)
    mocks.searchMemories.mockReturnValue(direct.promise)
    mocks.linked.mockReturnValue(linked.promise)
    mocks.details.mockResolvedValue({ ok: { linked: { id: "linked" } } })
    mocks.memoryById.mockReturnValue(linkedText.promise)

    const { result } = renderHook(useUnifiedMemorySearch)
    const done = result.search("trending")
    await settle()
    expect(result.isSearching).toBe(true)

    subjects.resolve({ ok: { results: [{ id: "s1", subjectText: "GitHub" }] } })
    await settle()
    expect(result.subjects.map((s) => s.id)).toEqual(["s1"])
    expect(result.memories).toEqual([])

    direct.resolve({ memories: [memory], details: {} })
    await settle()
    expect(result.memories.map((m) => m.id)).toEqual(["old-memory"])
    expect(result.isSearching).toBe(true)
    const firstRow = result.memories[0]

    // The search already found one of the two.
    linked.resolve({ ok: { pairIds: ["old-memory", "linked"] } })
    await settle()
    // Asked for together, not one after the other.
    expect(mocks.details).toHaveBeenCalledWith({ pairIDs: ["linked"], kg: "" })
    expect(mocks.memoryById).toHaveBeenCalledTimes(1)
    expect(result.isSearching).toBe(true)

    linkedText.resolve([{ ...memory, id: "linked" }])
    await done
    flush()
    expect(result.memories.map((m) => m.id)).toEqual(["old-memory", "linked"])
    // The same object, so its row is not drawn again and keeps focus.
    expect(result.memories[0]).toBe(firstRow)
    expect(result.pairDetails.linked).toBeDefined()
    expect(result.isSearching).toBe(false)
  })

  it("drops the last search's matches when a new one starts", async () => {
    mocks.searchMemories.mockResolvedValueOnce({
      memories: [memory],
      details: {},
    })
    const { result } = renderHook(useUnifiedMemorySearch)
    await result.search("first")
    flush()
    expect(result.memories).toHaveLength(1)
    mocks.searchMemories.mockReturnValueOnce(new Promise(() => {}))
    void result.search("second")
    flush()
    expect(result.memories).toEqual([])
  })

  it("does not expand subjects when the search was cleared", async () => {
    mocks.searchSubjects.mockResolvedValue({
      ok: { results: [{ id: "ignored" }] },
    })
    mocks.searchMemories.mockResolvedValue({ memories: [], details: {} })
    const { result } = renderHook(useUnifiedMemorySearch)
    const current = result.search("retired")
    result.clear()
    await current
    expect(mocks.linked).not.toHaveBeenCalled()
  })

  it.each(["success", "failure"] as const)(
    "keeps cleared search empty after a late %s and accepts a fresh query",
    async (completion) => {
      let resolveRequest!: (value: unknown) => void
      let rejectRequest!: (reason: Error) => void
      mocks.searchMemories.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          resolveRequest = resolve
          rejectRequest = reject
        })
      )
      if (completion === "failure") {
        mocks.searchSubjects.mockRejectedValueOnce(new Error("Offline"))
      }
      const { result } = renderHook(useUnifiedMemorySearch)
      const oldRequest = result.search("old query")
      flush()
      expect(result.isSearching).toBe(true)

      result.clear()
      flush()
      if (completion === "success") {
        resolveRequest({ memories: [memory], details: {} })
      } else {
        rejectRequest(new Error("Offline"))
      }
      await oldRequest

      flush()
      expect(result.searchTerm).toBeNull()
      flush()
      expect(result.isSearching).toBe(false)
      flush()
      expect(result.subjects).toEqual([])
      flush()
      expect(result.memories).toEqual([])
      flush()
      expect(result.externalMemories).toEqual([])
      flush()
      expect(result.error).toBeNull()

      const freshMemory = { ...memory, id: "fresh-memory" }
      mocks.searchMemories.mockResolvedValueOnce({
        memories: [freshMemory],
        details: {},
      })
      await result.search("fresh query")
      flush()
      expect(result.searchTerm).toBe("fresh query")
      flush()
      expect(result.memories).toEqual([{ ...freshMemory, kgID: "" }])
      flush()
      expect(result.isSearching).toBe(false)
    }
  )
})
