/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import BillingTabContent from "./BillingTabContent"

const mocks = vi.hoisted(() => ({
  isNative: false,
  userData: {
    balance: 0,
    email: "user@example.com",
    stripeCustomerID: undefined as string | undefined,
    subscriptionStatus: "free",
  },
  createBillingPortalSession: vi.fn(),
  createSubscriptionCheckoutSession: vi.fn(),
  openURLForCurrentPlatform: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    CreditCard: Icon,
    ExternalLink: Icon,
    Globe: Icon,
    Loader2: Icon,
    Sparkles: Icon,
  }
})

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => ({
    isLoading: false,
    data: {
      tiers: [
        {
          name: "Pro",
          description: "More Ditto-managed provider access.",
          features: [],
          mostPopular: true,
          planTier: 2,
          prices: [
            {
              amount: 1200,
              currency: "usd",
              interval: "month",
              lookupKey: "ditto_pro_monthly",
            },
          ],
        },
      ],
    },
  }),
}))

vi.mock("@/api/subscriptions", () => ({
  createBillingPortalSession: mocks.createBillingPortalSession,
  createSubscriptionCheckoutSession: mocks.createSubscriptionCheckoutSession,
  getSubscriptionTiers: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ email: "auth@example.com" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isLoading: false,
    data: mocks.userData,
  }),
}))

vi.mock("@/lib/desktop", () => ({
  openURLForCurrentPlatform: mocks.openURLForCurrentPlatform,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

describe("BillingTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isNative = false
    mocks.userData = {
      balance: 0,
      email: "user@example.com",
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
    }
    mocks.createBillingPortalSession.mockResolvedValue({
      url: "https://billing.stripe.com/session/test",
    })
    mocks.createSubscriptionCheckoutSession.mockResolvedValue({
      url: "https://checkout.stripe.com/session/test",
    })
    mocks.openURLForCurrentPlatform.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
  })

  it("preserves the native browser handoff instead of rendering checkout UI", () => {
    mocks.isNative = true

    render(() => <BillingTabContent />)

    expect(screen.getByText("Open heyditto.ai")).toBeInTheDocument()
    expect(screen.queryByText("Ditto billing")).toBeNull()
  })

  it("opens checkout sessions through the current platform URL helper", async () => {
    render(() => <BillingTabContent />)

    fireEvent.click(
      screen.getByRole("button", { name: /set up ditto billing/i })
    )

    await waitFor(() => {
      expect(mocks.createSubscriptionCheckoutSession).toHaveBeenCalledWith({
        email: "auth@example.com",
        lookupKey: "ditto_pro_monthly",
        planTier: 2,
      })
    })
    expect(mocks.openURLForCurrentPlatform).toHaveBeenCalledWith(
      "https://checkout.stripe.com/session/test"
    )
  })

  it("opens portal sessions through the current platform URL helper", async () => {
    mocks.userData = {
      balance: 0,
      email: "user@example.com",
      stripeCustomerID: "cus_test",
      subscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    fireEvent.click(
      screen.getByRole("button", { name: /manage subscription/i })
    )

    await waitFor(() => {
      expect(mocks.createBillingPortalSession).toHaveBeenCalledWith({
        stripeCustomerID: "cus_test",
      })
    })
    expect(mocks.openURLForCurrentPlatform).toHaveBeenCalledWith(
      "https://billing.stripe.com/session/test"
    )
  })
})
