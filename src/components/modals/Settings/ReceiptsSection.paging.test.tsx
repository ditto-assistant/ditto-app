/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ReceiptsResponse } from "@/api/receipts"
import ReceiptsSection, { RECEIPTS_PAGE_SIZE } from "./ReceiptsSection"

const mockState = vi.hoisted(() => ({
  rows: [] as ReceiptsResponse["receipts"],
  requests: [] as string[],
  /** When set, a later page's request waits for this before it settles. */
  gate: undefined as Promise<void> | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "paging-user" }) }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(async (path: string) => {
    mockState.requests.push(path)
    const params = new URL(path, "http://test").searchParams
    const limit = Number(params.get("limit") ?? 50)
    const offset = Number(params.get("offset") ?? 0)
    if (offset > 0) await mockState.gate
    return {
      receipts: mockState.rows.slice(offset, offset + limit),
      summary: [
        {
          leg: "ditto",
          calls: mockState.rows.length,
          dittoTokens: mockState.rows.length * 100_000,
          estimatedTokens: 0,
        },
      ],
    }
  }),
}))

function makeRows(count: number): ReceiptsResponse["receipts"] {
  const base = Date.parse("2026-11-26T09:00:00Z")
  return Array.from({ length: count }, (_, index) => ({
    id: count - index,
    timestamp: new Date(base - index * 60_000).toISOString(),
    leg: "ditto",
    model: `google/gemini-4-neon #${index + 1}`,
    dittoTokens: 100_000,
    estimatedTokens: 0,
    inputTokens: 1000,
    outputTokens: 100,
    totalTokens: 1100,
    cachedInputTokens: 0,
  }))
}

describe("ReceiptsSection real query pagination", () => {
  beforeEach(() => {
    mockState.rows = makeRows(60)
    mockState.requests = []
    mockState.gate = undefined
  })

  function renderSection() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ReceiptsSection />
      </QueryClientProvider>
    ))
  }
  const next = () => screen.getByRole("button", { name: /Next/ })
  const previous = () => screen.getByRole("button", { name: /Previous/ })

  it("keeps the pressed button and the rows while the next page loads", async () => {
    let open = () => {}
    mockState.gate = new Promise((resolve) => (open = resolve))
    renderSection()
    await screen.findByText("1–25 of 60")

    const pressed = next()
    pressed.focus()
    fireEvent.click(pressed)
    await waitFor(() =>
      expect(document.querySelector(".receipts-results")).toHaveAttribute(
        "aria-busy",
        "true"
      )
    )
    expect(document.activeElement === pressed).toBe(true)
    expect(screen.getByText("1–25 of 60")).toBeInTheDocument()

    open()
    await screen.findByText("26–50 of 60")
    expect(document.activeElement === pressed).toBe(true)

    // The last page turns Next off without taking focus from it.
    fireEvent.click(pressed)
    await screen.findByText("51–60 of 60")
    expect(document.activeElement === pressed).toBe(true)
    expect(pressed).toHaveAttribute("aria-disabled", "true")
  })

  it("keeps the pager when a later page fails, so Previous leads back", async () => {
    mockState.gate = Promise.reject(new Error("offline"))
    mockState.gate.catch(() => {})
    renderSection()
    await screen.findByText("1–25 of 60")

    const pressed = next()
    pressed.focus()
    fireEvent.click(pressed)
    await screen.findByText("Couldn't load receipts")
    expect(document.activeElement === pressed).toBe(true)

    fireEvent.click(previous())
    await screen.findByText("1–25 of 60")
  })

  it("shows the loading state, not old rows, after a filter change", async () => {
    renderSection()
    await screen.findByText("1–25 of 60")
    fireEvent.click(screen.getByRole("button", { name: "Your own keys" }))
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull())
    await screen.findByRole("table")
  })

  // Regression test for the Solid 2 projection-proxy cycle / OOM bug:
  // passing query.data.nextAnchor directly into the anchors signal subscribed
  // useReceiptsPage's options memo to its own projection store, leaving page 1
  // stuck and hanging/OOMing the tab on subsequent Next clicks.
  it("advances across multiple pages and returns without creating a reactive cycle", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ReceiptsSection />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(screen.getByText("1–25 of 60")).toBeInTheDocument()
    })
    expect(screen.getByText("Gemini 4 Neon #1")).toBeInTheDocument()

    // Page 1 -> Page 2
    fireEvent.click(screen.getByRole("button", { name: /Next/ }))
    await waitFor(() => {
      expect(screen.getByText("26–50 of 60")).toBeInTheDocument()
    })
    expect(
      screen.getByText(`Gemini 4 Neon #${RECEIPTS_PAGE_SIZE + 1}`)
    ).toBeInTheDocument()

    // Page 2 -> Page 3 (second Next click previously froze & OOM'd)
    fireEvent.click(screen.getByRole("button", { name: /Next/ }))
    await waitFor(() => {
      expect(screen.getByText("51–60 of 60")).toBeInTheDocument()
    })
    expect(
      screen.getByText(`Gemini 4 Neon #${RECEIPTS_PAGE_SIZE * 2 + 1}`)
    ).toBeInTheDocument()

    // Page 3 -> Page 2
    fireEvent.click(screen.getByRole("button", { name: /Previous/ }))
    await waitFor(() => {
      expect(screen.getByText("26–50 of 60")).toBeInTheDocument()
    })
  })
})
