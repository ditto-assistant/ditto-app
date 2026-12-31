/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { type ReceiptsResponse, ReceiptsResponseSchema } from "@/api/receipts"
import type { ReceiptsPageArgs } from "@/hooks/useReceiptsPage"
import ReceiptsSection, {
  matchingCalls,
  RECEIPTS_PAGE_SIZE,
} from "./ReceiptsSection"

const mocks = vi.hoisted(() => ({
  data: { receipts: [], summary: [] } as ReceiptsResponse | undefined,
  isSuccess: true,
  args: undefined as (() => ReceiptsPageArgs) | undefined,
  isPlaceholderData: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "receipt-user" }) }),
}))

// The page on screen is always the first page's response: Next only changes
// the requested anchor, which is what these tests read back.
vi.mock("@/hooks/useReceiptsPage", () => ({
  useReceiptsPage: (args: () => ReceiptsPageArgs) => {
    mocks.args = args
    const source = mocks.data
    return {
      data: source && {
        page: 0,
        shownBefore: 0,
        receipts: source.receipts.slice(0, 25),
        summary: source.summary,
        hasNext: source.receipts.length > 25,
        nextOffset: 25,
        nextAnchor: {
          offset: 25,
          shownBefore: 25,
          after: source.receipts[24] && {
            timestamp: source.receipts[24].timestamp,
            id: source.receipts[24].id,
          },
        },
      },
      isSuccess: mocks.isSuccess,
      isPending: !mocks.isSuccess,
      isError: false,
      isPlaceholderData: mocks.isPlaceholderData,
    }
  },
}))

describe("ReceiptsSection charge precision", () => {
  beforeEach(() => {
    mocks.data = { receipts: [], summary: [] }
    mocks.isSuccess = true
  })

  // Solid 2's deep() throws on undefined: the summary effect must not deep()
  // a response that has not arrived, or the whole Usage page fails to render.
  it("renders before the receipts response arrives", () => {
    mocks.data = undefined
    mocks.isSuccess = false
    // An effect's compute error is reported, not thrown into the render.
    const reported = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const { container } = render(() => <ReceiptsSection />)
      expect(container.querySelector(".receipts-settings")).not.toBeNull()
      expect(reported).not.toHaveBeenCalled()
    } finally {
      reported.mockRestore()
    }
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

  it("shows plan usage as a share and balance charges as usage credits", () => {
    const at = "2026-12-31T12:00:00Z"
    const row = (id: number, model: string, rest: object) => ({
      id,
      timestamp: at,
      leg: "ditto",
      model,
      ...rest,
    })
    mocks.data = ReceiptsResponseSchema.parse({
      receipts: [
        row(4, "Plan paid", {
          dittoTokens: 42_000,
          planShare: 0.0000036,
          receiptCount: 3,
          vcpu: 4,
          memoryGiB: 8,
          hourlyRateMicroUsd: 48_000,
        }),
        row(3, "Both paid", {
          dittoTokens: 2_500_000_000,
          planShare: 0.125,
          walletCredits: 1_500_000_000,
        }),
        row(2, "Balance paid", {
          dittoTokens: 30_000_000,
          walletCredits: 30_000_000,
        }),
        row(1, "Monthly paid", { dittoTokens: 5_000_000 }),
      ],
      summary: [
        {
          leg: "ditto",
          calls: 4,
          dittoTokens: 2_535_042_000,
          planShare: 0.1250036,
          walletCredits: 1_530_000_000,
        },
      ],
    })
    const { container } = render(() => <ReceiptsSection />)
    const cells = (model: string) =>
      within(screen.getByText(model).closest("tr")!)
        .getAllByRole("cell")
        .slice(1)
        .map((cell) => cell.textContent)

    expect(cells("Plan paid")).toEqual([
      "Plan paid4 vCPU / 8 GiB3 calls",
      "Plan usage",
      "0.00036% of weekly usage",
    ])
    expect(cells("Both paid").slice(1)).toEqual([
      "Plan usage and usage credits",
      "12.5% of weekly usage1.5B Ditto usage credits",
    ])
    expect(cells("Balance paid").slice(1)).toEqual([
      "Usage credits",
      "30M Ditto usage credits",
    ])
    expect(cells("Monthly paid").slice(1)).toEqual([
      "Plan usage",
      "Included in your plan",
    ])
    expect(container.querySelector("dd")).toHaveTextContent(
      "12.5% of weekly usage1.53B Ditto usage credits"
    )
    expect(container).not.toHaveTextContent("$")
  })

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

  it("totals only what the billing and app filters show", () => {
    mocks.data = ReceiptsResponseSchema.parse({
      summary: [
        { leg: "ditto", calls: 5, dittoTokens: 2_000_000_000 },
        {
          leg: "ditto",
          appID: "a",
          appName: "Notes",
          calls: 3,
          dittoTokens: 1_000_000_000,
        },
        { leg: "covered", calls: 32 },
      ],
    })
    const { container } = render(() => <ReceiptsSection />)
    const cards = () =>
      [...container.querySelectorAll(".receipt-totals > div")].map((card) =>
        [...card.children].map((part) => part.textContent)
      )
    const show = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
    }
    const covered = ["Covered by Ditto", "No Ditto charge", "32 calls"]
    expect(cards()).toEqual([["Ditto-billed", "$3.00", "8 calls"], covered])

    show("Covered")
    expect(cards()).toEqual([covered])
    show("Your own keys")
    expect(cards()).toEqual([])
    expect(screen.getByText("No receipts in this window.")).toBeVisible()

    show("Ditto-billed")
    fireEvent.change(screen.getByLabelText("Filter receipts by app"), {
      target: { value: "a" },
    })
    flush()
    expect(cards()).toEqual([["Ditto-billed", "$1.00", "3 calls"]])
  })

  it("renders machine size, vCPU/RAM, duration, and hourly rate for compute receipts", () => {
    mocks.data = ReceiptsResponseSchema.parse({
      receipts: [
        {
          id: 77,
          timestamp: "2026-12-18T16:00:00Z",
          leg: "ditto",
          category: "compute",
          serviceName: "builder-large-01",
          provider: "cathedral",
          machineSize: "large",
          vcpu: 8,
          memoryGiB: 16,
          durationSeconds: 3600,
          hourlyRateMicroUsd: 96_000,
          dittoTokens: 96_000_000,
        },
      ],
      summary: [{ leg: "ditto", calls: 1, dittoTokens: 96_000_000 }],
    })
    render(() => <ReceiptsSection />)
    const row = screen.getByText("builder-large-01").closest("tr")!
    expect(row).toHaveTextContent(
      "large · 8 vCPU / 16 GiB · 1h · $0.096/hr · cathedral"
    )
    expect(within(row).getAllByRole("cell").at(-1)).toHaveTextContent("$0.096")
  })
})

describe("ReceiptsSection model names", () => {
  it("names both spellings of a model the same and keeps the raw id", () => {
    mocks.isSuccess = true
    const models = ["claude-haiku-5-5", "anthropic/claude-haiku-5.5"]
    mocks.data = ReceiptsResponseSchema.parse({
      receipts: models.map((model, index) => ({
        id: index + 1,
        timestamp: "2026-12-24T13:18:00Z",
        leg: "ditto",
        model,
      })),
      summary: [{ leg: "ditto", calls: 2 }],
    })
    render(() => <ReceiptsSection />)
    expect(
      screen.getAllByText("Claude Haiku 5.5").map((el) => el.title)
    ).toEqual(models)
  })
})

describe("ReceiptsSection pagination", () => {
  const page = (count: number, calls = 58) =>
    ReceiptsResponseSchema.parse({
      receipts: Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        timestamp: "2026-11-07T14:10:00Z",
        leg: "byok",
        model: `Model ${index + 1}`,
      })),
      summary: [{ leg: "byok", calls }],
    })

  beforeEach(() => {
    mocks.isSuccess = true
    mocks.isPlaceholderData = false
  })

  it("shows one page, a total, and anchors Next on the last row shown", () => {
    // The page fetcher reports a next page; the section shows 25 rows.
    mocks.data = page(RECEIPTS_PAGE_SIZE + 1)
    render(() => <ReceiptsSection />)

    expect(screen.getAllByRole("row")).toHaveLength(RECEIPTS_PAGE_SIZE + 1)
    expect(screen.queryByText(`Model ${RECEIPTS_PAGE_SIZE + 1}`)).toBeNull()
    expect(screen.getByText("1–25 of 58")).toBeInTheDocument()
    expect(mocks.args?.()).toMatchObject({ page: 0, anchor: { offset: 0 } })
    expect(mocks.args?.().anchor.after).toBeUndefined()
    expect(screen.getByRole("button", { name: /Previous/ })).toHaveAttribute(
      "aria-disabled",
      "true"
    )

    fireEvent.click(screen.getByRole("button", { name: /Next/ }))
    flush()
    expect(mocks.args?.()).toMatchObject({
      page: 1,
      anchor: {
        offset: RECEIPTS_PAGE_SIZE,
        after: { id: RECEIPTS_PAGE_SIZE, timestamp: "2026-11-07T14:10:00Z" },
      },
    })
  })

  it("resets to the first page when a filter changes", () => {
    mocks.data = page(RECEIPTS_PAGE_SIZE + 1)
    render(() => <ReceiptsSection />)

    fireEvent.click(screen.getByRole("button", { name: /Next/ }))
    flush()
    expect(mocks.args?.().page).toBe(1)
    fireEvent.click(screen.getByRole("button", { name: "Your own keys" }))
    flush()
    expect(mocks.args?.()).toMatchObject({
      leg: "byok",
      page: 0,
      anchor: { offset: 0 },
    })
  })

  it("hides a summary total that contradicts a next page", () => {
    // The probe row proves more receipts exist than the summary admits.
    mocks.data = page(RECEIPTS_PAGE_SIZE + 1, RECEIPTS_PAGE_SIZE)
    render(() => <ReceiptsSection />)

    expect(screen.getByText("1–25")).toBeInTheDocument()
    expect(screen.queryByText(/ of /)).toBeNull()
    expect(screen.getByRole("button", { name: /Next/ })).toHaveAttribute(
      "aria-disabled",
      "false"
    )
  })

  it("labels the rows on screen, not the page being fetched", () => {
    // After Next, the page on screen is still page one until page two
    // arrives, so the range must not jump ahead of the rows.
    mocks.data = page(RECEIPTS_PAGE_SIZE + 1)
    render(() => <ReceiptsSection />)

    fireEvent.click(screen.getByRole("button", { name: /Next/ }))
    flush()
    expect(mocks.args?.().page).toBe(1)
    expect(screen.getByText("1–25 of 58")).toBeInTheDocument()
  })

  it("keeps the pager focusable but inert while a page loads", () => {
    mocks.data = page(RECEIPTS_PAGE_SIZE + 1)
    mocks.isPlaceholderData = true
    render(() => <ReceiptsSection />)

    const next = screen.getByRole("button", { name: /Next/ })
    expect(next).not.toBeDisabled()
    expect(next).toHaveAttribute("aria-disabled", "true")
    expect(document.querySelector(".receipts-results")).toHaveAttribute(
      "aria-busy",
      "true"
    )
    fireEvent.click(next)
    flush()
    expect(mocks.args?.().page).toBe(0)
  })

  it("hides the pager when everything fits on one page", () => {
    mocks.data = page(3)
    render(() => <ReceiptsSection />)
    expect(screen.queryByRole("navigation")).toBeNull()
  })

  it("counts calls for the active billing and app filters", () => {
    const summary = [
      { leg: "ditto", calls: 2, dittoTokens: 0, estimatedTokens: 0 },
      {
        leg: "ditto",
        appID: "a",
        appName: "A",
        calls: 3,
        dittoTokens: 0,
        estimatedTokens: 0,
      },
      { leg: "byok", calls: 5, dittoTokens: 0, estimatedTokens: 0 },
    ]
    expect(matchingCalls(summary, "", "")).toBe(10)
    expect(matchingCalls(summary, "ditto", "")).toBe(5)
    expect(matchingCalls(summary, "", "-")).toBe(7)
    expect(matchingCalls(summary, "ditto", "a")).toBe(3)
  })
})
