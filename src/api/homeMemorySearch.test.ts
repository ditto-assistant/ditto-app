import { beforeEach, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import { searchHomeMemories } from "./homeMemorySearch"
const mocks = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("@/api/homeData", () => ({ readHomeJSON: mocks.read }))
const input = {
  user: { uid: "alice" } as User,
  graphId: "app_project_owner",
  query: "Peyton dashboard",
  backendURL: "https://api.test",
  signal: new AbortController().signal,
}
beforeEach(() => vi.clearAllMocks())
it("preserves graph and principal and includes chat and externally saved evidence", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "pair1",
        timestamp: "2026-11-05T12:00:00Z",
        input: [{ type: "text", content: "Keep the panels configurable" }],
        output: [],
      },
    ],
    details: {},
    externalMemories: [
      {
        id: "external1",
        timestamp: "2026-11-04T12:00:00Z",
        content: "Peyton suggested notebooks",
        source: "Claude",
      },
    ],
  })
  const result = await searchHomeMemories(input)
  expect(mocks.read).toHaveBeenCalledWith(
    input.user,
    input.backendURL,
    expect.stringContaining("kg=app_project_owner"),
    input.signal,
    2_000_000
  )
  expect(result.sources.map((source) => source.id)).toEqual([
    "memory:pair1",
    "memory:external:external1",
  ])
  expect(result.sources[0].excerpt).toContain("Keep the panels configurable")
  expect(result.sources[1].excerpt).toContain("Peyton suggested notebooks")
})
it("bounds and deduplicates evidence while retaining external memories", async () => {
  mocks.read.mockResolvedValue({
    memories: Array.from({ length: 40 }, (_, i) => ({
      id: `p${i % 25}`,
      timestamp: "2026-11-05T12:00:00Z",
    })),
    details: {},
    externalMemories: Array.from({ length: 15 }, (_, i) => ({
      id: `e${i}`,
      timestamp: "2026-11-05T12:00:00Z",
      content: "x".repeat(3000),
      source: "Claude",
    })),
  })
  const result = await searchHomeMemories(input)
  expect(result.sources).toHaveLength(20)
  expect(new Set(result.sources.map((source) => source.id)).size).toBe(20)
  expect(
    result.sources.every(
      (source) => source.excerpt.length <= 1200 && source.title.length <= 160
    )
  ).toBe(true)
})
