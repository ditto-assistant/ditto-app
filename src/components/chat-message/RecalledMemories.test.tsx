import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import RecalledMemories, { recalledMemories } from "./RecalledMemories"

const viewMemory = vi.fn()
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory, isLoading: () => false }),
}))

const seed = (count: number): ContentV2 => ({
  type: "seed_memories",
  content: JSON.stringify({
    memories: Array.from({ length: count }, (_, i) => ({
      pairID: `memory-${i + 1}`,
      preview: `Memory number ${i + 1}`,
      timestamp: "2026-10-20T12:00:00Z",
    })),
  }),
})

describe("RecalledMemories", () => {
  afterEach(() => {
    cleanup()
    viewMemory.mockReset()
  })

  it("names the first memories as pills while the reply starts", () => {
    render(() => <RecalledMemories parts={[seed(5)]} starting />)
    expect(screen.getByTestId("recalled-memories-trigger")).toHaveTextContent(
      "Recalled 5 memories"
    )
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(2)
    expect(screen.getByTestId("recalled-memories-more")).toHaveTextContent("+3")
  })

  it("opens a memory from its pill", () => {
    render(() => <RecalledMemories parts={[seed(2)]} starting />)
    fireEvent.click(screen.getAllByTestId("recalled-memory-pill")[1])
    expect(viewMemory).toHaveBeenCalledWith("memory-2")
    expect(screen.queryByTestId("recalled-memories-more")).toBeNull()
  })

  it("stays one quiet line on the finished reply", () => {
    render(() => <RecalledMemories parts={[seed(1)]} starting={false} />)
    expect(screen.getByTestId("recalled-memories-trigger")).toHaveTextContent(
      /^Recalled 1 memory$/
    )
    expect(screen.queryByTestId("recalled-memory-pill")).toBeNull()
  })

  it("lists every memory from the finished reply's line", async () => {
    render(() => <RecalledMemories parts={[seed(3)]} starting={false} />)
    fireEvent.click(screen.getByTestId("recalled-memories-trigger"))
    const list = await screen.findByTestId("recalled-memories-list")
    expect(list.querySelectorAll("li button")).toHaveLength(3 + 1)
    fireEvent.click(screen.getByText("Memory number 3"))
    expect(viewMemory).toHaveBeenCalledWith("memory-3")
  })

  it("draws nothing when Ditto recalled nothing", () => {
    render(() => (
      <RecalledMemories parts={[{ type: "text", content: "Hi" }]} starting />
    ))
    expect(screen.queryByTestId("recalled-memories")).toBeNull()
  })

  it("reads only well-formed, non-empty recalls", () => {
    expect(recalledMemories(undefined)).toBeUndefined()
    expect(recalledMemories([seed(0)])).toBeUndefined()
    expect(
      recalledMemories([{ type: "seed_memories", content: "{not json" }])
    ).toBeUndefined()
    expect(recalledMemories([seed(2)])?.memories).toHaveLength(2)
  })

  it("drops entries that have no pair ID to open", () => {
    const part = (memories: unknown[]): ContentV2 => ({
      type: "seed_memories",
      content: JSON.stringify({ memories }),
    })
    expect(recalledMemories([part([{}, null])])).toBeUndefined()
    expect(
      recalledMemories([part([{}, { pairID: "kept", preview: "User: hi" }])])
        ?.memories
    ).toEqual([{ pairID: "kept", preview: "User: hi" }])
  })
})
