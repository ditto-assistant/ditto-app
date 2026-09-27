import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/api/memories"
import { useUnifiedMemorySearch } from "./useUnifiedMemorySearch"

const mocks = vi.hoisted(() => ({
  searchSubjects: vi.fn(),
  searchMemories: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "search-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/api/kg", () => ({
  searchSubjects: mocks.searchSubjects,
  getPairIdsBySubjectId: vi.fn(),
  getComprehensivePairDetails: vi.fn(),
}))
vi.mock("@/api/memories", () => ({
  searchMemoriesWithDetails: mocks.searchMemories,
  getMemoryById: vi.fn(),
}))

const memory: Memory = {
  id: "old-memory",
  timestamp: new Date("2026-09-19T12:00:00Z"),
  input: [{ type: "text", content: "Old query result" }],
  output: [],
}

describe("useUnifiedMemorySearch cancellation", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.searchSubjects.mockResolvedValue({ ok: { results: [] } })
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
      expect(result.isSearching).toBe(true)

      result.clear()
      if (completion === "success") {
        resolveRequest({ memories: [memory], details: {} })
      } else {
        rejectRequest(new Error("Offline"))
      }
      await oldRequest

      expect(result.searchTerm).toBeNull()
      expect(result.isSearching).toBe(false)
      expect(result.subjects).toEqual([])
      expect(result.memories).toEqual([])
      expect(result.externalMemories).toEqual([])
      expect(result.error).toBeNull()

      const freshMemory = { ...memory, id: "fresh-memory" }
      mocks.searchMemories.mockResolvedValueOnce({
        memories: [freshMemory],
        details: {},
      })
      await result.search("fresh query")
      expect(result.searchTerm).toBe("fresh query")
      expect(result.memories).toEqual([freshMemory])
      expect(result.isSearching).toBe(false)
    }
  )
})
