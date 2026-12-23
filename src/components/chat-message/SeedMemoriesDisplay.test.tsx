import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SeedMemoriesDisplay } from "./SeedMemoriesDisplay"

const viewMemory = vi.fn()
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory, isLoading: () => false }),
}))

describe("SeedMemoriesDisplay provenance and chronological badges", () => {
  afterEach(() => {
    cleanup()
    viewMemory.mockReset()
  })

  it("renders multi-hop provenance and current vs superseded chips while leaving direct items clean", async () => {
    render(() => (
      <SeedMemoriesDisplay
        memories={[
          {
            pairID: "direct-1",
            preview: "Regular direct match",
            matchKind: "direct",
          },
          {
            pairID: "bridge-1",
            preview: "Cedarpoint Clinic moved to Maple Ave",
            matchKind: "entity_bridge",
            bridgeTerm: "Cedarpoint Clinic",
            temporalState: "current",
          },
          {
            pairID: "hop-1",
            preview: "Parking garage access code",
            matchKind: "graph_hop",
          },
          {
            pairID: "date-1",
            preview: "Original March 14 appointment",
            matchKind: "date_backlink",
            linkedDate: "2026-03-14",
            temporalState: "superseded",
            supersededBy: "bridge-1",
          },
        ]}
      />
    ))

    await fireEvent.click(screen.getByText(/Recalled Memories/))

    const provenanceBadges = screen.getAllByTestId("seed-memory-provenance")
    expect(provenanceBadges).toHaveLength(3)
    expect(provenanceBadges[0]).toHaveTextContent(
      "Linked via Cedarpoint Clinic"
    )
    expect(provenanceBadges[1]).toHaveTextContent("Multi-hop")
    expect(provenanceBadges[2]).toHaveTextContent("Date link · 2026-03-14")

    const temporalBadges = screen.getAllByTestId("seed-memory-temporal")
    expect(temporalBadges).toHaveLength(2)
    expect(temporalBadges[0]).toHaveTextContent("Latest")
    expect(temporalBadges[1]).toHaveTextContent("Updated later")
  })

  it("renders exact-target correction link badges without cluttering unlinked notes", async () => {
    render(() => (
      <SeedMemoriesDisplay
        memories={[
          {
            pairID: "corr-note",
            preview: "Correction on Maya Lin: extension is 4412",
            temporalState: "current",
            correctsMemoryID: "orig-note",
          },
          {
            pairID: "orig-note",
            preview: "Maya Lin extension is 4410",
            temporalState: "superseded",
            supersededBy: "corr-note",
            correctedByMemoryID: "corr-note",
          },
          {
            pairID: "plain-note",
            preview: "Unrelated note",
          },
        ]}
      />
    ))

    await fireEvent.click(screen.getByText(/Recalled Memories/))

    const badges = screen.getAllByTestId("seed-memory-temporal")
    expect(badges).toHaveLength(2)
    expect(badges[0]).toHaveTextContent("Corrects earlier note")
    expect(badges[0]).toHaveAttribute("data-correction-link", "corrects")
    expect(badges[1]).toHaveTextContent("Corrected by later note")
    expect(badges[1]).toHaveAttribute("data-correction-link", "corrected_by")
  })

  it("renders Timeline · Entity provenance badge for entity_timeline recalls", async () => {
    render(() => (
      <SeedMemoriesDisplay
        memories={[
          {
            pairID: "direct-join",
            preview: "Maya Lin joined the design team",
            matchKind: "direct",
          },
          {
            pairID: "timeline-leave",
            preview: "Maya Lin left the company last week",
            matchKind: "entity_timeline",
            bridgeTerm: "Maya Lin",
          },
        ]}
      />
    ))

    await fireEvent.click(screen.getByText(/Recalled Memories/))

    const provenanceBadges = screen.getAllByTestId("seed-memory-provenance")
    expect(provenanceBadges).toHaveLength(1)
    expect(provenanceBadges[0]).toHaveTextContent("Timeline · Maya Lin")
  })

  it("renders Timeline anchor provenance and disambiguated_names hints cleanly", async () => {
    render(() => (
      <SeedMemoriesDisplay
        memories={[
          {
            pairID: "anchor-note",
            preview: "Met Alex for climbing trip after moving to Austin",
            matchKind: "temporal_anchor",
            bridgeTerm: "moved to Austin",
            disambiguated_names: [
              { mention: "Alex", resolved_full_name: "Alex Rivera" },
            ],
          },
          {
            pairID: "direct-note",
            preview: "Plain direct match without hints",
            matchKind: "direct",
          },
        ]}
      />
    ))

    await fireEvent.click(screen.getByText(/Recalled Memories/))

    const provenanceBadges = screen.getAllByTestId("seed-memory-provenance")
    expect(provenanceBadges).toHaveLength(1)
    expect(provenanceBadges[0]).toHaveTextContent(
      "Timeline anchor · moved to Austin"
    )

    const disambigChips = screen.getAllByTestId("seed-memory-disambiguation")
    expect(disambigChips).toHaveLength(1)
    expect(disambigChips[0]).toHaveTextContent("Alex → Alex Rivera")
    expect(disambigChips[0].getAttribute("title")).toContain("Alex Rivera")
  })
})
