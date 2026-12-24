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

  it("renders the Memory Orb card with up to 3 inline pills and +N overflow", () => {
    render(() => <RecalledMemories parts={[seed(5)]} starting />)
    expect(screen.getByTestId("recalled-memories")).toHaveTextContent(
      "Remembered"
    )
    expect(screen.getByTestId("memory-orb")).toBeInTheDocument()
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(3)
    expect(screen.getByTestId("recalled-memories-trigger")).toHaveTextContent(
      "+2"
    )
  })

  it("opens a memory from its pill", () => {
    render(() => <RecalledMemories parts={[seed(2)]} starting />)
    fireEvent.click(screen.getAllByTestId("recalled-memory-pill")[1])
    expect(viewMemory).toHaveBeenCalledWith("memory-2")
    expect(screen.queryByTestId("recalled-memories-trigger")).toBeNull()
  })

  it("keeps its pills stable while the reply streams in", () => {
    const [parts, setParts] = createSignal<ContentV2[]>([seed(4)])
    render(() => <RecalledMemories parts={parts()} starting />)
    const root = screen.getByTestId("recalled-memories")
    const pills = screen.getAllByTestId("recalled-memory-pill")
    const more = screen.getByTestId("recalled-memories-trigger")

    // Each streamed chunk hands over a new parts array.
    setParts([seed(4), { type: "text", content: "Filed" }])
    flush()
    setParts([seed(4), { type: "text", content: "Filed DITTO-2216" }])
    flush()
    // The finished reply re-serializes the same recall with retrieval metadata
    // (which stays hidden from the consumer card).
    const saved = JSON.parse(seed(4).content!) as Record<string, unknown>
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
    expect(after).toHaveLength(3)
    expect(after[0]).toBe(pills[0])
    expect(after[1]).toBe(pills[1])
    expect(after[2]).toBe(pills[2])
    expect(screen.getByTestId("recalled-memories-trigger")).toBe(more)
    expect(screen.queryByText(/How these were picked/i)).toBeNull()
  })

  it("shows the remembered pill directly on a finished reply without debug noise", () => {
    render(() => <RecalledMemories parts={[seed(1)]} starting={false} />)
    expect(screen.getByTestId("recalled-memories")).toHaveTextContent(
      "Remembered"
    )
    expect(screen.getAllByTestId("recalled-memory-pill")).toHaveLength(1)
    expect(screen.queryByTestId("recalled-memories-trigger")).toBeNull()
  })

  it("expands and collapses remaining memories inline while keeping trigger focusable", () => {
    const { container } = render(() => (
      <RecalledMemories parts={[seed(5)]} starting={false} />
    ))
    const trigger = screen.getByTestId("recalled-memories-trigger")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveTextContent("+2")

    fireEvent.click(trigger)
    flush()
    const list = screen.getByTestId("recalled-memories-list")
    expect(container.contains(list)).toBe(true)
    expect(screen.getAllByTestId("recalled-memory-pill")).toHaveLength(5)
    expect(screen.getByTestId("recalled-memories-trigger")).toBe(trigger)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger).toHaveTextContent("Show fewer")

    fireEvent.click(screen.getByText("Memory number 5"))
    flush()
    expect(viewMemory).toHaveBeenCalledWith("memory-5")

    fireEvent.click(trigger)
    flush()
    expect(screen.getAllByTestId("recalled-memory-pill")).toHaveLength(3)
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveTextContent("+2")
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
    fireEvent.click(screen.getByText("Memory number 2"))
    flush()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(viewMemory).toHaveBeenCalledWith("memory-2")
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

  it("renders subtle provenance and chronological cues without cluttering direct memories", () => {
    const part: ContentV2 = {
      type: "seed_memories",
      content: JSON.stringify({
        memories: [
          {
            pairID: "direct-only",
            preview: "Plain direct memory",
            matchKind: "direct",
          },
          {
            pairID: "bridged-current",
            preview: "Cedarpoint Clinic moved to Maple Ave",
            matchKind: "entity_bridge",
            bridgeTerm: "Cedarpoint Clinic",
            temporalState: "current",
          },
          {
            pairID: "date-superseded",
            preview: "Old clinic address on Oak St",
            matchKind: "date_backlink",
            linkedDate: "2026-03-14",
            temporalState: "superseded",
            supersededBy: "bridged-current",
          },
        ],
      }),
    }

    render(() => <RecalledMemories parts={[part]} starting={false} />)
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(3)

    // Direct memory carries no extra badge clutter.
    expect(pills[0]).not.toHaveAttribute("data-match-kind")
    expect(pills[0]).not.toHaveAttribute("data-temporal-state")
    expect(pills[0]).not.toHaveClass("chat-memory-card-pill--muted")

    // Bridged current memory shows entity link and Latest cue.
    expect(pills[1]).toHaveAttribute("data-match-kind", "entity_bridge")
    expect(pills[1]).toHaveTextContent("Linked via Cedarpoint Clinic")
    expect(pills[1]).toHaveTextContent("Latest")

    // Superseded date-linked memory shows Date link + muted Updated later cue.
    expect(pills[2]).toHaveAttribute("data-match-kind", "date_backlink")
    expect(pills[2]).toHaveAttribute("data-temporal-state", "superseded")
    expect(pills[2]).toHaveClass("chat-memory-card-pill--muted")
    expect(pills[2]).toHaveTextContent("Date link")
    expect(pills[2]).toHaveTextContent("Updated later")
  })

  it("renders Similar phrase, Relationship chain, and Fuzzy match cues cleanly", () => {
    const part: ContentV2 = {
      type: "seed_memories",
      content: JSON.stringify({
        memories: [
          {
            pairID: "echo-1",
            preview: "Plumber fixed the leaking shutoff valve",
            matchKind: "descriptive_echo",
            bridgeTerm: "leaking shutoff valve under the sink",
          },
          {
            pairID: "chain-1",
            preview: "Maya Chen adopted Mochi",
            matchKind: "relationship_chain",
            bridgeTerm: "Elena → Maya Chen",
          },
          {
            pairID: "fuzzy-1",
            preview: "Hotel confirmation ORD-3753",
            matchKind: "fuzzy_match",
            bridgeTerm: "3753",
          },
        ],
      }),
    }

    render(() => <RecalledMemories parts={[part]} starting={false} />)
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(3)

    expect(pills[0]).toHaveAttribute("data-match-kind", "descriptive_echo")
    expect(pills[0]).toHaveTextContent("Similar phrase")

    expect(pills[1]).toHaveAttribute("data-match-kind", "relationship_chain")
    expect(pills[1]).toHaveTextContent("Relationship chain")

    expect(pills[2]).toHaveAttribute("data-match-kind", "fuzzy_match")
    expect(pills[2]).toHaveTextContent("Fuzzy match")
  })

  it("renders Entity timeline cues cleanly while keeping direct matches uncluttered", () => {
    const part: ContentV2 = {
      type: "seed_memories",
      content: JSON.stringify({
        memories: [
          {
            pairID: "direct-1",
            preview: "Maya Lin joined the design team in Austin",
            matchKind: "direct",
          },
          {
            pairID: "timeline-1",
            preview: "Maya Lin left the company last week",
            matchKind: "entity_timeline",
            bridgeTerm: "Maya Lin",
          },
        ],
      }),
    }

    render(() => <RecalledMemories parts={[part]} starting={false} />)
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(2)

    expect(pills[0]).not.toHaveAttribute("data-match-kind")
    expect(pills[1]).toHaveAttribute("data-match-kind", "entity_timeline")
    expect(pills[1]).toHaveTextContent("Entity timeline")
  })

  it("renders Corrects earlier note and Corrected by later note cues cleanly", () => {
    const part: ContentV2 = {
      type: "seed_memories",
      content: JSON.stringify({
        memories: [
          {
            pairID: "corr-1",
            preview: "Correction on Jon Smyth: works in Austin",
            temporalState: "current",
            correctsMemoryID: "orig-1",
          },
          {
            pairID: "orig-1",
            preview: "Jon Smyth works in Denver",
            temporalState: "superseded",
            supersededBy: "corr-1",
            correctedByMemoryID: "corr-1",
          },
          {
            pairID: "neighbor-1",
            preview: "Jon Smith works in Boston",
          },
        ],
      }),
    }

    render(() => <RecalledMemories parts={[part]} starting={false} />)
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(3)

    expect(pills[0]).toHaveAttribute("data-correction-link", "corrects")
    expect(pills[0]).toHaveTextContent("Corrects earlier note")
    expect(pills[0]).not.toHaveClass("chat-memory-card-pill--muted")

    expect(pills[1]).toHaveAttribute("data-correction-link", "corrected_by")
    expect(pills[1]).toHaveTextContent("Corrected by later note")
    expect(pills[1]).toHaveClass("chat-memory-card-pill--muted")

    expect(pills[2]).not.toHaveAttribute("data-correction-link")
    expect(pills[2]).not.toHaveAttribute("data-temporal-state")
  })

  it("renders Timeline anchor badge and disambiguated_names hint chips without cluttering direct memories", () => {
    const part: ContentV2 = {
      type: "seed_memories",
      content: JSON.stringify({
        memories: [
          {
            pairID: "anchor-1",
            preview: "Trip to Denver after Austin move",
            matchKind: "temporal_anchor",
            bridgeTerm: "moved to Austin",
            disambiguated_names: [
              { mention: "Alex", resolved_full_name: "Alex Chen" },
            ],
          },
          {
            pairID: "plain-1",
            preview: "Regular direct match",
            matchKind: "direct",
          },
        ],
      }),
    }

    render(() => <RecalledMemories parts={[part]} starting={false} />)
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(2)

    expect(pills[0]).toHaveAttribute("data-match-kind", "temporal_anchor")
    expect(pills[0]).toHaveTextContent("Timeline anchor")
    expect(pills[0]).toHaveTextContent("Alex → Alex Chen")
    expect(pills[0].getAttribute("title")).toContain("moved to Austin")
    expect(pills[0].getAttribute("title")).toContain("Alex Chen")

    const hintChips = screen.getAllByTestId("recalled-memory-disambiguation")
    expect(hintChips).toHaveLength(1)
    expect(hintChips[0]).toHaveTextContent("Alex → Alex Chen")

    expect(pills[1]).not.toHaveAttribute("data-match-kind")
    expect(pills[1]).not.toHaveTextContent("Timeline anchor")
    expect(pills[1]).not.toHaveTextContent("→")
  })

  it("renders taxonomic_match and canonical_gloss provenance badges cleanly", () => {
    const part: ContentV2 = {
      type: "seed_memories",
      content: JSON.stringify({
        memories: [
          {
            pairID: "tax-1",
            preview: "Booked a tasting in Bordeaux",
            matchKind: "taxonomic_match",
            bridgeTerm: "wine region",
          },
          {
            pairID: "gloss-1",
            preview: "Order 5 kg of Cu wire",
            matchKind: "canonical_gloss",
            bridgeTerm: "copper",
          },
        ],
      }),
    }

    render(() => <RecalledMemories parts={[part]} starting={false} />)
    const pills = screen.getAllByTestId("recalled-memory-pill")
    expect(pills).toHaveLength(2)

    expect(pills[0]).toHaveAttribute("data-match-kind", "taxonomic_match")
    expect(pills[0]).toHaveTextContent("Category match")
    expect(pills[0].getAttribute("title")).toContain("wine region")

    expect(pills[1]).toHaveAttribute("data-match-kind", "canonical_gloss")
    expect(pills[1]).toHaveTextContent("Alternate form")
    expect(pills[1].getAttribute("title")).toContain("copper")
  })
})
