import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ThreadCompaction } from "@/api/threadCompaction"
import {
  CompactionGhostChip,
  CompactionLiveIndicator,
  formatCompactedAt,
} from "./ThreadCompactionGhost"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { Check: Icon, Layers: Icon, Loader2: Icon, XIcon: Icon }
})

const compacted: ThreadCompaction = {
  threadID: "main",
  status: "idle",
  rawBufferCount: 5,
  triggerThreshold: 12,
  keepCount: 5,
  lastCompactedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  compactedState: {
    currentObjective: "Plan the Lisbon trip",
    knowledgeDiff: "Dates fixed to October",
    activeConstraints: "Budget under 2k",
    summary: "We compared flights and picked October.",
  },
}

const empty: ThreadCompaction = {
  ...compacted,
  lastCompactedAt: null,
  compactedState: null,
}

afterEach(() => cleanup())

describe("formatCompactedAt", () => {
  it("renders relative time and tolerates bad input", () => {
    const now = Date.parse("2026-09-06T12:00:00Z")
    expect(formatCompactedAt("2026-09-06T11:58:00Z", now)).toMatch(/2 minutes/)
    expect(formatCompactedAt("2026-09-05T12:00:00Z", now)).toMatch(
      /yesterday|1 day/
    )
    expect(formatCompactedAt("garbage", now)).toBe("")
    expect(formatCompactedAt(null, now)).toBe("")
  })
})

describe("CompactionGhostChip", () => {
  it("renders nothing without a compacted state", () => {
    render(() => <CompactionGhostChip compaction={empty} />)
    expect(screen.queryByTestId("compaction-ghost")).toBeNull()
    cleanup()
    render(() => <CompactionGhostChip compaction={null} />)
    expect(screen.queryByTestId("compaction-ghost")).toBeNull()
  })

  it("shows the ghost pill and opens the summary dialog with all sections", async () => {
    render(() => <CompactionGhostChip compaction={compacted} />)
    const chip = screen.getByRole("button", {
      name: /earlier conversation compacted/i,
    })
    expect(chip.getAttribute("aria-haspopup")).toBe("dialog")
    expect(chip.className).toContain("border-dashed")
    expect(chip.closest(".message-pair")).toBeNull()
    fireEvent.click(chip)
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    expect(dialog.textContent).toContain("Plan the Lisbon trip")
    expect(dialog.textContent).toContain("Dates fixed to October")
    expect(dialog.textContent).toContain("Budget under 2k")
    expect(dialog.textContent).toContain(
      "We compared flights and picked October."
    )
    expect(dialog.textContent).toContain("Updated 5 minutes ago")
  })
})

describe("CompactionLiveIndicator", () => {
  it("shows progress while a pass is running", () => {
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "running", pairs: 12, at: Date.now() }}
        compaction={empty}
      />
    ))
    const row = screen.getByTestId("compaction-live")
    expect(row.getAttribute("data-status")).toBe("running")
    expect(row.textContent).toContain("folding 12 turns")
  })

  it("offers the summary on completion and hides skipped passes", async () => {
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "completed", pairs: 12, at: Date.now() }}
        compaction={compacted}
      />
    ))
    expect(screen.getByTestId("compaction-live").textContent).toContain(
      "Compacted 12 turns"
    )
    fireEvent.click(screen.getByRole("button", { name: /view summary/i }))
    const dialog = await screen.findByTestId("compaction-summary-dialog")
    expect(dialog.textContent).toContain("Plan the Lisbon trip")
    cleanup()
    render(() => (
      <CompactionLiveIndicator
        live={{ status: "skipped", pairs: 0, at: Date.now() }}
        compaction={empty}
      />
    ))
    expect(screen.queryByTestId("compaction-live")).toBeNull()
  })
})
