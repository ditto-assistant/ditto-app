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
})
