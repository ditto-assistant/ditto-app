/// <reference lib="dom" />
import { render, screen, within } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { type ReceiptsResponse, ReceiptsResponseSchema } from "@/api/receipts"
import ReceiptsSection from "./ReceiptsSection"

const mocks = vi.hoisted(() => ({
  data: { receipts: [], summary: [] } as ReceiptsResponse,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "receipt-user" }) }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    data: mocks.data,
    isSuccess: true,
    isPending: false,
    isError: false,
  }),
}))

describe("ReceiptsSection charge precision", () => {
  beforeEach(() => {
    mocks.data = { receipts: [], summary: [] }
  })

  it.each([
    [0, "$0.00"],
    [1, "Less than $0.0001"],
    [30_000, "Less than $0.0001"],
    [100_000, "$0.0001"],
    [2_500_000, "$0.0025"],
    [1_250_000_000, "$1.25"],
  ])(
    "uses consistent nonzero precision for %s tokens in totals and rows",
    (tokens, expected) => {
      mocks.data = ReceiptsResponseSchema.parse({
        receipts: [
          {
            id: 1,
            timestamp: "2026-09-22T12:00:00Z",
            leg: "ditto",
            model: "Receipt model",
            dittoTokens: tokens,
          },
        ],
        summary: [{ leg: "ditto", calls: 1, dittoTokens: tokens }],
      })
      const { container } = render(() => <ReceiptsSection />)

      expect(container.querySelector("dd")).toHaveTextContent(expected)
      const row = screen.getByText("Receipt model").closest("tr")!
      expect(within(row).getAllByRole("cell").at(-1)).toHaveTextContent(
        expected
      )
      if (tokens > 0) expect(row).not.toHaveTextContent(/\$0\.00(?:\s|$)/)
    }
  )

  it.each(["byok", "covered"])(
    "does not present %s usage as a Ditto charge",
    (leg) => {
      mocks.data = ReceiptsResponseSchema.parse({
        receipts: [
          {
            id: 1,
            timestamp: "2026-09-22T12:00:00Z",
            leg,
            model: "Provider model",
            dittoTokens: 0,
          },
        ],
        summary: [{ leg, calls: 1, dittoTokens: 0 }],
      })
      const { container } = render(() => <ReceiptsSection />)
      expect(container.querySelector("dd")).toHaveTextContent("No Ditto charge")
      const row = screen.getByText("Provider model").closest("tr")!
      expect(within(row).getAllByRole("cell").at(-1)).toHaveTextContent("—")
    }
  )
})
