import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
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

  it("keeps its pills while the reply streams in", () => {
    const [parts, setParts] = createSignal<ContentV2[]>([seed(3)])
    render(() => <RecalledMemories parts={parts()} starting />)
    const root = screen.getByTestId("recalled-memories")
    const pills = screen.getAllByTestId("recalled-memory-pill")
    const more = screen.getByTestId("recalled-memories-more")

    // Each streamed chunk hands over a new parts array.
    setParts([seed(3), { type: "text", content: "Filed" }])
    flush()
    setParts([seed(3), { type: "text", content: "Filed DITTO-2216" }])
    flush()
    // The finished reply re-serializes the same recall with its retrieval.
    const saved = JSON.parse(seed(3).content!) as Record<string, unknown>
    setParts([
      {
        type: "seed_memories",
        content: JSON.stringify({ retrieval: { hybrid: true }, ...saved }),
      },
      { type: "text", content: "Filed DITTO-2216." },
    ])
    flush()

    expect(screen.getByTestId("recalled-memories")).toBe(root)
    const after = screen.getAllByTestId("recalled-memory-pill")
    expect(after).toHaveLength(2)
    expect(after[0]).toBe(pills[0])
    expect(after[1]).toBe(pills[1])
    expect(screen.getByTestId("recalled-memories-more")).toBe(more)
  })

  it("stays one quiet line on the finished reply", () => {
    render(() => <RecalledMemories parts={[seed(1)]} starting={false} />)
    expect(screen.getByTestId("recalled-memories-trigger")).toHaveTextContent(
      /^Recalled 1 memory$/
    )
    expect(screen.queryByTestId("recalled-memory-pill")).toBeNull()
  })

  it("expands every memory in place from the finished reply's line", () => {
    const { container } = render(() => (
      <RecalledMemories parts={[seed(3)]} starting={false} />
    ))
    const trigger = screen.getByTestId("recalled-memories-trigger")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(screen.queryByTestId("recalled-memories-list")).toBeNull()

    fireEvent.click(trigger)
    flush()
    const list = screen.getByTestId("recalled-memories-list")
    // Inline in the reply, not portalled to a floating layer.
    expect(container.contains(list)).toBe(true)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger.getAttribute("aria-controls")).toBe(list.id)
    expect(screen.getAllByTestId("recalled-memory-row")).toHaveLength(3)

    fireEvent.click(screen.getByText("Memory number 3"))
    flush()
    expect(viewMemory).toHaveBeenCalledWith("memory-3")
    // Opening a memory leaves the list where it was.
    expect(screen.getByTestId("recalled-memories-list")).toBe(list)

    fireEvent.click(trigger)
    flush()
    expect(screen.queryByTestId("recalled-memories-list")).toBeNull()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  // DITTO-2860: the memory viewer is a separate window in #modal-root, below
  // the dialog layer; left open, the audit dialog covered it.
  it("closes an enclosing dialog before opening a memory", () => {
    const onOpenChange = vi.fn()
    render(() => (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Agent message via MCP</DialogTitle>
          <RecalledMemories parts={[seed(2)]} starting={false} />
        </DialogContent>
      </Dialog>
    ))
    flush()
    fireEvent.click(screen.getByTestId("recalled-memories-trigger"))
    flush()
    fireEvent.click(screen.getByText("Memory number 2"))
    flush()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(viewMemory).toHaveBeenCalledWith("memory-2")
  })

  it("expands the rest in place from +N while the reply starts", () => {
    render(() => <RecalledMemories parts={[seed(5)]} starting />)
    fireEvent.click(screen.getByTestId("recalled-memories-more"))
    flush()
    expect(screen.getAllByTestId("recalled-memory-row")).toHaveLength(5)
    // The list replaces the pills rather than repeating them.
    expect(screen.queryByTestId("recalled-memory-pill")).toBeNull()
    expect(screen.getByTestId("recalled-memories-trigger")).toHaveAttribute(
      "aria-expanded",
      "true"
    )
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
