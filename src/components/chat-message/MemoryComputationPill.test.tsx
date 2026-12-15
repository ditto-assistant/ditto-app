import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { MemoryComputationPill } from "./MemoryComputationPill"

afterEach(cleanup)

describe("MemoryComputationPill", () => {
  it("renders nothing when computation metadata is absent or unverified", () => {
    const { container: empty } = render(() => <MemoryComputationPill />)
    expect(empty.textContent).toBe("")

    const { container: unverified } = render(() => (
      <MemoryComputationPill
        computation={{
          memoriesAnalyzed: 4,
          summary: "Skipped",
          durationMs: 12,
          verified: false,
        }}
      />
    ))
    expect(unverified.textContent).toBe("")
  })

  it("shows a compact collapsed pill and reveals structured details when toggled", () => {
    render(() => (
      <MemoryComputationPill
        computation={{
          memoriesAnalyzed: 6,
          summary: "Computed sum 100 (avg 33.33) across 6 memories",
          operation: "numeric_total",
          details: [
            "Total retrieved: 6 (5 unique, 1 duplicate)",
            "Date range: 2026-01-01 to 2026-01-21 (20 days)",
          ],
          durationMs: 9,
          verified: true,
        }}
      />
    ))

    const trigger = screen.getByTestId("memory-computation-trigger")
    expect(trigger).toHaveTextContent("Verified across 6 memories")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("memory-computation-details")).toBeNull()

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const details = screen.getByTestId("memory-computation-details")
    expect(details).toHaveTextContent("Computed sum 100")
    expect(details).toHaveTextContent(
      "Total retrieved: 6 (5 unique, 1 duplicate)"
    )
    expect(details).toHaveTextContent("9 ms")

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("memory-computation-details")).toBeNull()
  })

  it("uses singular phrasing for a single memory", () => {
    render(() => (
      <MemoryComputationPill
        computation={{
          memoriesAnalyzed: 1,
          summary: "Verified 1 record",
          durationMs: 2,
          verified: true,
        }}
      />
    ))
    expect(screen.getByTestId("memory-computation-trigger")).toHaveTextContent(
      "Verified across 1 memory"
    )
  })

  it("renders tailored collapsible verification cues for list completeness and temporal state replay", () => {
    render(() => (
      <MemoryComputationPill
        computation={{
          memoriesAnalyzed: 5,
          summary:
            "Verified list completeness across 5 retrieved memories (1 additional candidate(s) reviewed)",
          operation: "list_completeness",
          details: [
            "Checked 1 uncited retrieved candidate(s) sharing 3 anchor cue(s) with 2 cited memories",
          ],
          durationMs: 4,
          verified: true,
        }}
      />
    ))

    const trigger = screen.getByTestId("memory-computation-trigger")
    expect(trigger).toHaveTextContent("List verified across 5 memories")
    fireEvent.click(trigger)
    flush()
    const details = screen.getByTestId("memory-computation-details")
    expect(details).toHaveTextContent("List completeness check")
    expect(details).toHaveTextContent("1 uncited retrieved candidate")

    cleanup()

    render(() => (
      <MemoryComputationPill
        computation={{
          memoriesAnalyzed: 4,
          summary: "Replayed 4 event(s) as of 2026-03-15: 2 active, 2 removed",
          operation: "event_state_replay",
          details: [
            "As-of cutoff: through 2026-03-15 (1 later event(s) excluded)",
            "Active items (2): Standing Desk ($450), Monitor Arm ($120)",
          ],
          durationMs: 3,
          verified: true,
        }}
      />
    ))

    const replayTrigger = screen.getByTestId("memory-computation-trigger")
    expect(replayTrigger).toHaveTextContent("State replayed across 4 memories")
    fireEvent.click(replayTrigger)
    flush()
    const replayDetails = screen.getByTestId("memory-computation-details")
    expect(replayDetails).toHaveTextContent("Temporal state replay")
    expect(replayDetails).toHaveTextContent("Standing Desk ($450)")
  })
})
