/// <reference lib="dom" />
import { createSignal } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ReceiptsResponse } from "@/api/receipts"
import ReceiptsSection, { RECEIPTS_PAGE_SIZE } from "./ReceiptsSection"

const mockState = vi.hoisted(() => ({
  rows: [] as ReceiptsResponse["receipts"],
  uid: (() => "paging-user") as () => string,
  requests: [] as string[],
  heldPage: undefined as
    | { offset?: number; started: () => void; response: Promise<void> }
    | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mockState.uid() }) }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(async (path: string) => {
    mockState.requests.push(path)
    const params = new URL(path, "http://test").searchParams
    const limit = Number(params.get("limit") ?? 50)
    const offset = Number(params.get("offset") ?? 0)
    const rows = mockState.rows
    if (offset === (mockState.heldPage?.offset ?? 25) && mockState.heldPage) {
      mockState.heldPage.started()
      await mockState.heldPage.response
    }
    return {
      receipts: rows.slice(offset, offset + limit),
      summary: [
        {
          leg: "ditto",
          calls: rows.length,
          dittoTokens: rows.length * 100_000,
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
    mockState.heldPage = undefined
    mockState.uid = () => "paging-user"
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
    expect(screen.getByText("google/gemini-4-neon #1")).toBeInTheDocument()

    // Page 1 -> Page 2: keyboard focus stays on the same pager button.
    const next = screen.getByRole("button", { name: /Next/ })
    next.focus()
    fireEvent.click(next)
    await waitFor(() => {
      expect(screen.getByText("26–50 of 60")).toBeInTheDocument()
    })
    expect(
      screen.getByText(`google/gemini-4-neon #${RECEIPTS_PAGE_SIZE + 1}`)
    ).toBeInTheDocument()

    expect(screen.getByRole("button", { name: /Next/ })).toBe(next)
    expect(next).toHaveFocus()

    // Page 2 -> Page 3 (second Next click previously froze & OOM'd)
    fireEvent.click(screen.getByRole("button", { name: /Next/ }))
    await waitFor(() => {
      expect(screen.getByText("51–60 of 60")).toBeInTheDocument()
    })
    expect(
      screen.getByText(`google/gemini-4-neon #${RECEIPTS_PAGE_SIZE * 2 + 1}`)
    ).toBeInTheDocument()

    expect(screen.getByRole("button", { name: /Next/ })).toBe(next)
    expect(next).toHaveFocus()

    // Page 3 -> Page 2 -> Page 1 retains Previous as well.
    const previous = screen.getByRole("button", { name: /Previous/ })
    previous.focus()
    fireEvent.click(previous)
    await waitFor(() => {
      expect(screen.getByText("26–50 of 60")).toBeInTheDocument()
    })
    expect(screen.getByRole("button", { name: /Previous/ })).toBe(previous)
    expect(previous).toHaveFocus()
    fireEvent.click(previous)
    await waitFor(() => {
      expect(screen.getByText("1–25 of 60")).toBeInTheDocument()
    })
    expect(screen.getByRole("button", { name: /Previous/ })).toBe(previous)
    expect(previous).toHaveFocus()
  })

  it("retains the focused pager and displayed range while the next page is held", async () => {
    let release!: () => void
    let started!: () => void
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    mockState.heldPage = {
      started,
      response: new Promise<void>((resolve) => {
        release = resolve
      }),
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ReceiptsSection />
      </QueryClientProvider>
    ))
    await screen.findByText("1–25 of 60")
    const next = screen.getByRole("button", { name: /Next/ })
    next.focus()
    fireEvent.click(next)
    try {
      await requestStarted
      await waitFor(() => expect(next).toHaveAttribute("aria-disabled", "true"))
      expect(screen.getByRole("button", { name: /Next/ })).toBe(next)
      expect(next).toHaveFocus()
      expect(screen.getByText("1–25 of 60")).toBeInTheDocument()
      expect(screen.getByText("google/gemini-4-neon #1")).toBeInTheDocument()
      // Repeated activation during the request cannot skip the held page.
      fireEvent.click(next)
      expect(
        mockState.requests.filter((path) => path.includes("offset=25"))
      ).toHaveLength(1)
    } finally {
      release()
    }
    await screen.findByText("26–50 of 60")
    expect(screen.getByRole("button", { name: /Next/ })).toBe(next)
    expect(next).toHaveFocus()
  })
  it.each(["account", "filter"] as const)(
    "clears the previous receipts during a pending %s change",
    async (change) => {
      const [uid, setUID] = createSignal("paging-user")
      mockState.uid = uid
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={queryClient}>
          <ReceiptsSection />
        </QueryClientProvider>
      ))
      await screen.findByText("google/gemini-4-neon #1")
      let started!: () => void
      let release!: () => void
      const requestStarted = new Promise<void>((resolve) => {
        started = resolve
      })
      mockState.heldPage = {
        offset: 0,
        started,
        response: new Promise<void>((resolve) => {
          release = resolve
        }),
      }
      mockState.rows = makeRows(2).map((row) => ({
        ...row,
        model: `Changed ${row.id}`,
      }))
      if (change === "account") setUID("another-user")
      else
        fireEvent.click(screen.getByRole("button", { name: "Your own keys" }))
      try {
        await requestStarted
        await waitFor(() =>
          expect(screen.queryByText("google/gemini-4-neon #1")).toBeNull()
        )
        expect(screen.queryByText("Changed 2")).toBeNull()
      } finally {
        release()
      }
      await screen.findByText("Changed 2")
      expect(screen.queryByText("google/gemini-4-neon #1")).toBeNull()
    }
  )
})
