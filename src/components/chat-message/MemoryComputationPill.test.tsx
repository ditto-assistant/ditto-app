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
})
