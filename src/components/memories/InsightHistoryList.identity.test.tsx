import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { InsightReport } from "@/api/insights"
import InsightHistoryList from "./InsightHistoryList"

const [reports, setReports] = createSignal<InsightReport[]>([])

vi.mock("@/hooks/useInsightHistory", () => ({
  useInsightHistory: () => ({
    reports,
    isError: () => false,
    isLoading: () => false,
    hasNextPage: () => false,
    isFetchingNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  setReports([])
  flush()
})

const report = (title: string, memories: number, id = "report-1") =>
  ({
    id,
    title,
    summary: title,
    kind: "memory",
    status: "ready",
    scope: { subjectIds: [] },
    highlights: { stats: { memories } },
    citations: [],
    createdAt: "2026-09-07T12:00:00Z",
  }) as unknown as InsightReport

describe("InsightHistoryList identity", () => {
  it("retains the report row, reads current metadata, and removes safely", async () => {
    setReports([
      report("Original report", 1),
      report("Second report", 1, "report-2"),
      report("Third report", 1, "report-3"),
    ])
    flush()
    const onSelect = vi.fn()
    render(() => <InsightHistoryList onSelect={onSelect} />)

    const row = screen.getByRole("button", { name: /Original report/ })
    const survivor = screen.getByRole("button", { name: /Second report/ })
    setReports([
      report("Updated report", 2),
      report("Second report", 1, "report-2"),
      report("Third report", 1, "report-3"),
    ])
    flush()

    const updated = screen.getByRole("button", { name: /Updated report/ })
    expect(updated).toBe(row)
    await fireEvent.click(updated)
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Updated report" })
    )

    setReports([
      report("Second report", 1, "report-2"),
      report("Third report", 1, "report-3"),
    ])
    flush()
    expect(screen.queryByRole("button", { name: /Updated report/ })).toBeNull()
    expect(screen.getByRole("button", { name: /Second report/ })).toBe(survivor)
  })
})
