import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Referral, ReferralsMe } from "@/api/referrals"
import ReferralsTabContent from "./ReferralsTabContent"

const B = 1_000_000_000

const mocks = vi.hoisted(() => ({
  flag: true,
  retryState: undefined as undefined | (() => string),
  data: undefined as unknown,
  isError: false,
  refetch: vi.fn(),
  copy: vi.fn(async (_text: string) => true),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag && mocks.retryState?.() !== "flag-off",
}))

vi.mock("@/hooks/useReferrals", () => ({
  useReferrals: () => ({
    query: {
      get isError() {
        return mocks.retryState ? mocks.retryState() === "error" : mocks.isError
      },
      refetch: mocks.refetch,
    },
    data: () => (mocks.retryState?.() === "pending" ? undefined : mocks.data),
  }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: (text: string) => mocks.copy(text),
}))

const referral = (
  status: string,
  overrides: Partial<Referral> = {}
): Referral => ({
  id: Math.floor(Math.random() * 1e6),
  status,
  displayName: `Friend ${status}`,
  planTier: 2,
  attributedAt: "2026-04-01T00:00:00Z",
  convertedAt: null,
  qualifiesAt: null,
  qualifiedAt: null,
  stayedAt: null,
  earnedTokens: 0,
  pendingTokens: 0,
  ...overrides,
})

const programme = (overrides: Partial<ReferralsMe> = {}): ReferralsMe => ({
  enabled: true,
  code: "abcd-2345",
  link: "https://heyditto.ai/r/abcd-2345",
  rewards: [
    {
      planTier: 1,
      planName: "Spark",
      monthlyPriceCents: 500,
      refereeTokens: 2.5 * B,
      referrerTokens: 3.75 * B,
      instantTokens: 1.5 * B,
      stayedTokens: 0.9375 * B,
    },
    {
      planTier: 4,
      planName: "Legend",
      monthlyPriceCents: 10000,
      refereeTokens: 50 * B,
      referrerTokens: 75 * B,
      instantTokens: 30 * B,
      stayedTokens: 18.75 * B,
    },
  ],
  totals: {
    earnedTokens: 7.5 * B,
    pendingTokens: 4.5 * B,
    attributed: 0,
    converted: 0,
    qualified: 0,
  },
  referrals: [],
  referredBy: null,
  ...overrides,
})

const renderTab = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <ReferralsTabContent />
    </TranslationProvider>
  ))

beforeEach(() => {
  mocks.retryState = undefined
  mocks.flag = true
  mocks.data = programme()
  mocks.isError = false
  vi.clearAllMocks()
})

afterEach(cleanup)

describe("ReferralsTabContent", () => {
  it("shows a not-enabled state and no link when the flag is off", () => {
    mocks.flag = false
    renderTab()
    expect(
      screen.getByText("Referrals aren't enabled for your account yet")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("referral-link")).toBeNull()
    expect(screen.queryByText("Rewards")).toBeNull()
  })

  it("shows the not-enabled state when the backend says the programme is off", () => {
    mocks.data = programme({ enabled: false, code: "", link: "" })
    renderTab()
    expect(
      screen.getByText("Referrals aren't enabled for your account yet")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("referral-link")).toBeNull()
  })

  it("shows a loading row, then an error with retry", () => {
    mocks.data = undefined
    const { unmount } = renderTab()
    expect(screen.getByText("Loading your referrals…")).toBeInTheDocument()
    unmount()

    mocks.isError = true
    renderTab()
    expect(screen.getByRole("alert")).toHaveTextContent("Referrals unavailable")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it.each(["success", "error", "flag-off", "disabled", "pointer", "moved"])(
    "handles referral retry focus on %s",
    async (scenario) => {
      const [state, setState] = createSignal("error")
      mocks.retryState = state
      mocks.data = undefined
      mocks.refetch.mockImplementationOnce(() => setState("pending"))
      render(() => (
        <TranslationProvider translations={{}}>
          <button>Elsewhere</button>
          <ReferralsTabContent />
        </TranslationProvider>
      ))
      const retry = screen.getByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail: scenario === "pointer" ? 1 : 0 })
      expect(
        await screen.findByText("Loading your referrals…")
      ).toBeInTheDocument()
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" })
      if (scenario === "moved") elsewhere.focus()
      if (scenario !== "error" && scenario !== "flag-off")
        mocks.data = programme({ enabled: scenario !== "disabled" })
      setState(scenario)
      flush()
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      const target =
        scenario === "error"
          ? screen.getByRole("button", { name: "Try again" })
          : scenario === "disabled" || scenario === "flag-off"
            ? screen.getByText("Referrals aren't enabled for your account yet")
            : screen.getByTestId("referral-link")
      if (scenario === "moved") expect(elsewhere).toHaveFocus()
      else if (scenario === "pointer") expect(target).not.toHaveFocus()
      else expect(target).toHaveFocus()
    }
  )

  it("shows versioned subscriber rewards and keeps historical plan rewards", () => {
    const historical = programme().rewards
    mocks.data = programme({
      rewards: [
        ...historical,
        {
          planTier: 103,
          planName: "Pro",
          planVersion: "2026_10_actual_usage_v5",
          planKey: "pro",
          monthlyPriceCents: 9700,
          refereeTokens: 12.5 * B,
          referrerTokens: 18.75 * B,
          instantTokens: 7.5 * B,
          stayedTokens: 4.6875 * B,
        },
      ],
      referrals: [referral("converted", { planTier: 103, planName: "Pro" })],
    })
    renderTab()
    const row = screen.getByRole("row", { name: /Pro.*\$97\/mo/ })
    expect(row).toHaveTextContent("$12.50")
    expect(row).toHaveTextContent("$18.75")
    expect(screen.getAllByText("Other plan").length).toBe(2)
    expect(screen.getByRole("list", { name: "Referrals" })).toHaveTextContent(
      "Pro"
    )
    expect(
      screen.getByRole("list", { name: "Referrals" })
    ).not.toHaveTextContent("Tier 103")
    expect(
      screen.getByText(/Extra seats do not create extra rewards/)
    ).toBeTruthy()
  })
  it("renders the link, reward table, explanation and totals when enabled", () => {
    renderTab()
    expect(screen.getByTestId("referral-link")).toHaveTextContent(
      "https://heyditto.ai/r/abcd-2345"
    )
    // The intro says this once; the Rewards steps explain what counts.
    expect(
      screen.getAllByText(/Your invite counts when they actually use it\./)
    ).toHaveLength(1)

    const table = screen.getByRole("table")
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent)
    expect(headers).toEqual([
      "Plan",
      "Your friend gets",
      "You get",
      "If they stay 90 days",
    ])
    const spark = table.querySelector('[data-plan-tier="1"]') as HTMLElement
    expect(spark).toHaveTextContent("Flex")
    expect(spark).toHaveTextContent("$5/mo")
    expect(spark).toHaveTextContent("$2.50")
    expect(spark).toHaveTextContent("$3.75")
    expect(spark).toHaveTextContent("+$0.94")
    const legend = table.querySelector('[data-plan-tier="4"]') as HTMLElement
    expect(legend).toHaveTextContent("Legend")
    expect(legend).toHaveTextContent("$50.00")
    expect(legend).toHaveTextContent("$75.00")
    expect(legend).toHaveTextContent("+$18.75")

    expect(
      screen.getByText(/40% of your reward right away/)
    ).toBeInTheDocument()
    expect(screen.getByText(/used Ditto on 7 days/)).toBeInTheDocument()
    expect(screen.getByText(/Stayed Bonus\./)).toBeInTheDocument()

    expect(screen.getByTestId("referrals-earned")).toHaveTextContent("$7.50")
    expect(screen.getByTestId("referrals-pending")).toHaveTextContent("$4.50")
  })

  it("shows an empty state when nobody has signed up yet", () => {
    renderTab()
    expect(screen.getByText("No referrals yet")).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Referrals" })).toBeNull()
  })

  it("lists a referral in every status with its chip, plan, amounts and next milestone", () => {
    mocks.data = programme({
      referrals: [
        referral("attributed", { planTier: 0 }),
        referral("converted", {
          convertedAt: "2026-04-02T00:00:00Z",
          qualifiesAt: "2026-05-02T12:00:00Z",
          earnedTokens: 3 * B,
          pendingTokens: 4.5 * B,
        }),
        referral("qualified", {
          planTier: 3,
          convertedAt: "2026-01-02T12:00:00Z",
          earnedTokens: 15 * B,
          pendingTokens: 3.75 * B,
        }),
        referral("stayed", { planTier: 1, earnedTokens: 4.6875 * B }),
        referral("expired", { planTier: 0 }),
        referral("disqualified"),
      ],
    })
    renderTab()

    const list = screen.getByRole("list", { name: "Referrals" })
    const rows = within(list).getAllByRole("listitem")
    expect(rows).toHaveLength(6)
    const row = (status: string) =>
      rows.find((item) => item.textContent?.includes(`Friend ${status}`))!

    const chip = (status: string) =>
      row(status).querySelector(`[data-referral-status="${status}"]`)
    expect(chip("attributed")).toHaveTextContent("Signed up")
    expect(chip("converted")).toHaveTextContent("Subscribed")
    expect(chip("qualified")).toHaveTextContent("Counted")
    expect(chip("stayed")).toHaveTextContent("Stayed")
    expect(chip("expired")).toHaveTextContent("Expired")
    expect(chip("disqualified")).toHaveTextContent("Didn't count")

    // attributed: 90 days from attribution to subscribe.
    expect(row("attributed")).toHaveTextContent(/Has until .*2026 to subscribe/)
    expect(row("attributed")).not.toHaveTextContent("Plus")
    // converted: the backend's day-30 date, plan and both amounts.
    expect(row("converted")).toHaveTextContent("Plus")
    expect(row("converted")).toHaveTextContent(/Day 30 check on May 2, 2026/)
    expect(row("converted")).toHaveTextContent("$3.00 earned")
    expect(row("converted")).toHaveTextContent("$4.50 pending")
    // qualified: Stayed Bonus 90 days after the first payment.
    expect(row("qualified")).toHaveTextContent("Pro")
    expect(row("qualified")).toHaveTextContent(
      /Stayed Bonus on Apr 2, 2026 if still subscribed/
    )
    expect(row("qualified")).toHaveTextContent("$15.00 earned")
    // settled rows have no next milestone and no pending amount.
    for (const status of ["stayed", "expired", "disqualified"]) {
      expect(row(status)).not.toHaveTextContent(
        /Has until|Day 30 check|Stayed Bonus on/
      )
      expect(row(status)).not.toHaveTextContent("pending")
    }
    expect(row("stayed")).toHaveTextContent("$4.69 earned")
    expect(row("disqualified")).toHaveTextContent(
      "Refund, chargeback, or a program rule"
    )
  })

  it("renders an unknown future status without failing the list", () => {
    mocks.data = programme({ referrals: [referral("paused")] })
    renderTab()
    expect(screen.getByRole("list", { name: "Referrals" })).toHaveTextContent(
      "Unknown"
    )
  })

  it("copies the link", async () => {
    renderTab()
    fireEvent.click(screen.getByRole("button", { name: "Copy" }))
    flush()
    await waitFor(() =>
      expect(mocks.copy).toHaveBeenCalledWith("https://heyditto.ai/r/abcd-2345")
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Invite link copied")
    )
  })

  it("offers Share only when the browser can share", async () => {
    renderTab()
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull()
    cleanup()

    const share = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "share", {
      value: share,
      configurable: true,
    })
    try {
      renderTab()
      fireEvent.click(screen.getByRole("button", { name: "Share" }))
      flush()
      await waitFor(() =>
        expect(share).toHaveBeenCalledWith(
          expect.objectContaining({ url: "https://heyditto.ai/r/abcd-2345" })
        )
      )
    } finally {
      delete (navigator as { share?: unknown }).share
    }
  })
})
