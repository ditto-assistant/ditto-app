/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import ReceiptsSection from "./ReceiptsSection"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "member-1" }) }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: { url: () => string }) => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    get data() {
      const url = new URL(options.url(), "https://example.test")
      const offset = Number(url.searchParams.get("offset") ?? 0)
      const limit = Number(url.searchParams.get("limit"))
      const leg = url.searchParams.get("leg")
      const all = Array.from({ length: 23 }, (_, index) => ({
        id: index + 1,
        timestamp: "2026-09-23T00:00:00Z",
        leg: index % 2 ? "byok" : "ditto",
        model: `Model ${index + 1}`,
        dittoTokens: 100,
      })).filter((receipt) => !leg || receipt.leg === leg)
      return {
        receipts: all.slice(offset, offset + limit),
        summary: [{ leg: "ditto", calls: 12, dittoTokens: 1200 }],
      }
    },
  }),
}))

describe("ReceiptsSection pagination", () => {
  it("shows ten receipts at a time and resets to the first page when a filter changes", async () => {
    render(() => <ReceiptsSection />)
    expect(screen.getByText("Model 1")).toBeInTheDocument()
    expect(screen.getByText("Model 10")).toBeInTheDocument()
    expect(screen.queryByText("Model 11")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    await waitFor(() =>
      expect(screen.getByText("Model 11")).toBeInTheDocument()
    )
    expect(screen.queryByText("Model 1")).toBeNull()
    expect(screen.getByText("Page 2")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Your own keys" }))
    await waitFor(() => expect(screen.getByText("Model 2")).toBeInTheDocument())
    expect(screen.getByText("Page 1")).toBeInTheDocument()
    expect(screen.queryByText("Model 1")).toBeNull()
  })
})
