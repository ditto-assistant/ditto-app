import { describe, expect, it } from "vitest"
import { withoutMemory } from "./useSubjectMemories"

const row = (pairId: string) => ({
  pairId,
  headline: pairId,
  description: "",
  timestampFormatted: "",
})
const data = {
  pageParams: [0, 2],
  pages: [
    { memories: [row("a"), row("b")], files: [], total: 5, nextOffset: 2 },
    { memories: [row("c")], files: [], total: 5, nextOffset: 3 },
  ],
}

describe("withoutMemory", () => {
  it("removes the row and moves the total and next offset with it", () => {
    const next = withoutMemory(data, "b")
    expect(
      next?.pages.map((page) => page.memories.map((m) => m.pairId))
    ).toEqual([["a"], ["c"]])
    expect(next?.pages.map((page) => page.total)).toEqual([4, 4])
    expect(next?.pages.at(-1)?.nextOffset).toBe(2)
  })

  it("keeps the same data when the memory is not loaded", () => {
    expect(withoutMemory(data, "z")).toBe(data)
    expect(withoutMemory(undefined, "a")).toBeUndefined()
  })
})
