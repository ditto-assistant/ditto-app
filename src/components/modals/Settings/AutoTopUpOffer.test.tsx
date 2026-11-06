/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AutoTopUp } from "@/api/autoTopUp"
import AutoTopUpOffer from "./AutoTopUpOffer"

const mocks = vi.hoisted(() => ({
  autoTopUp: vi.fn(),
  subscription: vi.fn(),
  native: false,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/api/autoTopUp", async (original) => ({
  ...(await original<typeof import("@/api/autoTopUp")>()),
  getAutoTopUp: mocks.autoTopUp,
}))
vi.mock("@/api/resourceSubscriptions", async (original) => ({
  ...(await original<typeof import("@/api/resourceSubscriptions")>()),
  getResourceSubscription: mocks.subscription,
}))

function autoTopUp(overrides: Partial<AutoTopUp> = {}): AutoTopUp {
  return {
    enabled: false,
    amountCents: 2500,
    thresholdCents: 500,
    monthlyBudgetCents: 0,
    monthlySpentCents: 0,
    monthlyReservedCents: 0,
    pending: false,
    status: "disabled",
    paymentMethodReady: false,
    ...overrides,
  }
}
function subscription(overrides: Record<string, unknown> = {}) {
  return {
    available: true,
    testOnlyEconomics: false,
    planVersion: "v5",
    planKey: "solo",
    legacy: false,
    status: "active",
    paidSeats: 1,
    assignedSeats: 1,
    assignedMemberUIDs: [],
    periodStart: "",
    periodEnd: "",
    price: {
      available: true,
      amountCents: 2000,
      currency: "usd",
      interval: "month",
    },
    ...overrides,
  }
}
function renderOffer() {
  const onSetUp = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <AutoTopUpOffer onSetUp={onSetUp} />
    </QueryClientProvider>
  ))
  return onSetUp
}
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve()
    flush()
  }
}

describe("post-subscribe auto-top-up offer", () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mocks.native = false
    mocks.autoTopUp.mockReset().mockResolvedValue(autoTopUp())
    mocks.subscription.mockReset().mockResolvedValue(subscription())
  })

  it("offers auto-top-up after subscribing, and only opens the setup form", async () => {
    sessionStorage.setItem(
      "ditto.subscriptionCheckoutReturn",
      String(Date.now())
    )
    const onSetUp = renderOffer()
    expect(await screen.findByText("Avoid future disruptions")).toBeTruthy()
    expect(screen.getByText("Your subscription is active.")).toBeTruthy()
    // No consent control lives here: authorization stays in the card's form.
    expect(screen.queryByRole("checkbox")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Choose auto-top-up limits" })
    )
    expect(onSetUp).toHaveBeenCalledTimes(1)
  })

  it("reads a Stripe return still in the URL and waits for the webhook", async () => {
    // The panel mounted before HomeScreen cleaned the URL: no marker yet.
    window.history.replaceState(
      {},
      "",
      "/settings/usage?success=true&session_id=cs_test_1"
    )
    mocks.subscription
      .mockResolvedValueOnce(subscription({ status: "incomplete" }))
      .mockResolvedValue(subscription())
    try {
      renderOffer()
      expect(
        sessionStorage.getItem("ditto.subscriptionCheckoutReturn")
      ).not.toBeNull()
      await settle()
      expect(screen.queryByText("Avoid future disruptions")).toBeNull()
      // The brief re-read picks up the plan once the webhook has landed.
      expect(
        await screen.findByText(
          "Avoid future disruptions",
          {},
          { timeout: 6_000 }
        )
      ).toBeTruthy()
      expect(mocks.subscription.mock.calls.length).toBeGreaterThanOrEqual(2)
    } finally {
      window.history.replaceState({}, "", "/")
    }
  }, 10_000)

  it("remembers Not now for this account", async () => {
    renderOffer()
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }))
    flush()
    expect(screen.queryByText("Avoid future disruptions")).toBeNull()
    expect(
      localStorage.getItem("ditto.autoTopUpOfferDismissed:me")
    ).not.toBeNull()
  })

  it.each([
    ["auto-top-up is already on", {}, { enabled: true, status: "ready" }],
    ["sales are paused", {}, { status: "unavailable" }],
    ["a payment hold needs attention", {}, { status: "payment_hold" }],
    ["the plan is Free", { planKey: "free", status: "none" }, {}],
    ["the plan is pay-as-you-go", { planKey: "payg" }, {}],
    ["checkout has not settled", { status: "incomplete" }, {}],
    ["no subscription exists", { status: "none" }, {}],
  ])("stays hidden when %s", async (_label, sub, top) => {
    mocks.subscription.mockResolvedValue(subscription(sub))
    mocks.autoTopUp.mockResolvedValue(autoTopUp(top as Partial<AutoTopUp>))
    renderOffer()
    await settle()
    expect(mocks.subscription).toHaveBeenCalled()
    expect(mocks.autoTopUp).toHaveBeenCalled()
    expect(screen.queryByText("Avoid future disruptions")).toBeNull()
  })

  it("stays hidden in native builds", async () => {
    mocks.native = true
    renderOffer()
    await settle()
    expect(mocks.subscription).not.toHaveBeenCalled()
    expect(screen.queryByText("Avoid future disruptions")).toBeNull()
  })
})
