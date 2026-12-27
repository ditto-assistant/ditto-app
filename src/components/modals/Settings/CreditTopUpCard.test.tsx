import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CreditTopUpCard from "./CreditTopUpCard"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "user-1" } as { uid: string } | null,
  isNative: false,
  isNativeIOS: false,
  packsQuery: {
    data: {
      packs: [
        {
          id: "credits_10",
          revenueCatProductId: "ditto_credits_10",
          tokens: 10_000_000_000,
          label: "$10 credit pack",
          sortOrder: 1,
        },
      ],
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  },
  productsQuery: {
    data: [
      {
        currencyCode: "USD",
        description: "10B Ditto credits",
        price: 9.99,
        priceText: "$9.99",
        productId: "ditto_credits_10",
        title: "Ditto Credits",
      },
    ],
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  },
  isRevenueCatPurchaseCancelled: vi.fn(() => false),
  purchaseRevenueCatCreditProduct: vi.fn(),
  revenueCatPurchaseErrorSummary: vi.fn(() => null as string | null),
  refreshRevenueCatCreditPurchase: vi.fn(),
  startTokenCheckout: vi.fn(),
  setupCreditFunding: vi.fn(),
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
  userQuery: {
    data: { balance: 0 },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isError: false,
    refetch: vi.fn(),
  },
}))

async function flushPromises() {
  await Promise.resolve()
  await Promise.resolve()
}

vi.mock("@tanstack/solid-query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const options = factory()
    return options.queryKey[0] === "revenuecat-credit-products"
      ? mocks.productsQuery
      : mocks.packsQuery
  },
}))

vi.mock("@/lib/toast", () => ({
  toast: mocks.toast,
}))

vi.mock("@/api/buyTokens", () => ({
  DEFAULT_TOKEN_TOPUP_USD: 5,
  MAX_TOKEN_TOPUP_USD: 999_999,
  MIN_TOKEN_TOPUP_USD: 5,
  estimateCreditCheckoutTotalCents: (usd: number) => {
    const creditCents = usd * 100
    const numerator = creditCents + 80
    return (
      Math.floor(numerator / 971) * 1000 +
      Math.floor(((numerator % 971) * 1000 + 970) / 971)
    )
  },
  estimateCreditProcessingFeeCents: (usd: number) => {
    const creditCents = usd * 100
    const numerator = creditCents + 80
    const totalCents =
      Math.floor(numerator / 971) * 1000 +
      Math.floor(((numerator % 971) * 1000 + 970) / 971)
    return totalCents - creditCents
  },
  estimateTokenTopUpTokens: (usd: number) => usd * 1_000_000_000,
  startTokenCheckout: mocks.startTokenCheckout,
  setupCreditFunding: mocks.setupCreditFunding,
}))

vi.mock("@/api/creditPacks", () => ({
  getCreditPacks: vi.fn(),
  refreshRevenueCatCreditPurchase: mocks.refreshRevenueCatCreditPurchase,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

const analytics = vi.hoisted(() => vi.fn())
vi.mock("@/lib/analytics", () => ({ track: analytics }))
vi.mock("./PayWithTaoCard", () => ({
  default: (props: { usd: number | null }) => (
    <span data-testid="shared-target">{props.usd}</span>
  ),
}))

vi.mock("@/lib/platform", () => ({
  isNativeAndroidPlatform: () => false,
  isNativeIOSPlatform: () => mocks.isNativeIOS,
  isNativePlatform: () => mocks.isNative,
}))

vi.mock("@/lib/revenueCatPurchases", () => ({
  getRevenueCatOwnershipConflictMessage: () =>
    "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support.",
  getRevenueCatStoreName: () => "Apple",
  isRevenueCatOwnershipConflict: (error: unknown) => {
    const candidate = error as {
      code?: string
      payload?: { code?: string }
      userInfo?: { errorCode?: string | number }
    }
    return (
      candidate?.code === "7" ||
      String(candidate?.userInfo?.errorCode ?? "") === "7" ||
      candidate?.payload?.code === "revenuecat_ownership_conflict"
    )
  },
  isRevenueCatPurchaseCancelled: mocks.isRevenueCatPurchaseCancelled,
  loadRevenueCatCreditProducts: vi.fn(),
  purchaseRevenueCatCreditProduct: mocks.purchaseRevenueCatCreditProduct,
  REVENUECAT_OWNERSHIP_CONFLICT_MESSAGE:
    "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support.",
  revenueCatPurchaseErrorSummary: mocks.revenueCatPurchaseErrorSummary,
  REVENUECAT_TRANSACTION_PENDING_CODE: "revenuecat_transaction_pending",
  REVENUECAT_VERIFICATION_UNAVAILABLE_CODE:
    "revenuecat_ownership_verification_unavailable",
}))

describe("CreditTopUpCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.authUser = { uid: "user-1" }
    mocks.isNative = false
    mocks.isNativeIOS = false
    mocks.packsQuery.data = {
      packs: [
        {
          id: "credits_10",
          revenueCatProductId: "ditto_credits_10",
          tokens: 10_000_000_000,
          label: "$10 credit pack",
          sortOrder: 1,
        },
      ],
    }
    mocks.packsQuery.isError = false
    mocks.packsQuery.isLoading = false
    mocks.packsQuery.isPending = false
    mocks.productsQuery.data = [
      {
        currencyCode: "USD",
        description: "10B Ditto credits",
        price: 9.99,
        priceText: "$9.99",
        productId: "ditto_credits_10",
        title: "Ditto Credits",
      },
    ]
    mocks.productsQuery.isError = false
    mocks.productsQuery.isLoading = false
    mocks.productsQuery.isPending = false
    mocks.isRevenueCatPurchaseCancelled.mockReturnValue(false)
    mocks.revenueCatPurchaseErrorSummary.mockReturnValue(null)
    mocks.userQuery.isPending = false
    mocks.userQuery.isError = false
    mocks.userQuery.data = { balance: 0 }
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("shares the $5 default and custom USD input with the embedded payment methods", () => {
    mocks.userQuery.data = { balance: 0 }
    render(() => <CreditTopUpCard embedded />)
    expect(screen.getByLabelText("Pack price (USD)")).toHaveValue(5)
    expect(screen.getByRole("button", { name: "Pay by card" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "$1,000" }))
    flush()
    expect(screen.getByLabelText("Pack price (USD)")).toHaveValue(1000)
    expect(screen.getByTestId("credit-top-up-fee-summary")).toHaveTextContent(
      "Card total before tax"
    )
    expect(screen.getByTestId("shared-target")).toHaveTextContent("1000")
    fireEvent.input(screen.getByLabelText("Pack price (USD)"), {
      target: { value: "4" },
    })
    flush()
    expect(screen.getByTestId("shared-target")).toBeEmptyDOMElement()
  })
  it("uses Stripe token checkout on web", async () => {
    mocks.userQuery.data = { balance: 2_500_000_000 }
    mocks.startTokenCheckout.mockResolvedValue(undefined)

    const { container } = render(() => <CreditTopUpCard />)

    expect(
      screen.getByRole("region", { name: "Buy credits" })
    ).toBeInTheDocument()
    expect(container.querySelector('[data-slot="card"]')).toBeNull()
    expect(
      screen.getByText("Current balance").closest(".settings-row")
    ).not.toBeNull()
    expect(
      screen.getByText(
        /A one-time credit pack from \$5 plus a Stripe processing fee\./
      )
    ).toHaveTextContent("It does not start a subscription or auto-refill.")
    expect(screen.queryByText(/Top up/)).toBeNull()
    expect(screen.getByText("2.5B credits")).toBeInTheDocument()
    expect(screen.getByLabelText("Pack price (USD)")).toHaveValue(5)
    expect(screen.getByText("You get")).toBeInTheDocument()
    expect(screen.getAllByText("5B credits").length).toBeGreaterThanOrEqual(1)
    const feeSummary = screen.getByTestId("credit-top-up-fee-summary")
    expect(feeSummary).toHaveTextContent("You receive5B credits")
    expect(feeSummary).toHaveTextContent("Pack price$5.00")
    expect(feeSummary).toHaveTextContent("Payment processing fee (Stripe)$0.98")
    expect(feeSummary).toHaveTextContent("Checkout total (before tax)$5.98")
    expect(feeSummary).toHaveTextContent(
      "Processing fees and sales tax do not add credits."
    )

    expect(
      screen
        .getAllByRole("button", { name: /^\$/ })
        .map((button) => button.textContent)
    ).toEqual(["$5", "$25", "$50", "$100", "$250", "$500", "$1,000"])
    fireEvent.click(screen.getByRole("button", { name: "$100" }))
    expect(analytics).toHaveBeenCalledWith("credit_top_up", {
      action: "preset",
      amount_usd: 100,
    })
    flush()
    await waitFor(() => {
      expect(screen.getAllByText("100B credits").length).toBeGreaterThanOrEqual(
        1
      )
      expect(screen.getByTestId("credit-top-up-fee-summary")).toHaveTextContent(
        "$3.82"
      )
      expect(screen.getByTestId("credit-top-up-fee-summary")).toHaveTextContent(
        "$103.82"
      )
    })
    fireEvent.input(screen.getByLabelText("Pack price (USD)"), {
      target: { value: "5" },
    })
    flush()
    await waitFor(() => {
      expect(screen.getAllByText("5B credits").length).toBeGreaterThanOrEqual(1)
    })

    fireEvent.click(screen.getByRole("button", { name: /Buy credits/i }))
    flush()

    await waitFor(() => {
      expect(mocks.startTokenCheckout).toHaveBeenCalledWith(5)
      expect(analytics).toHaveBeenCalledWith("credit_top_up", {
        action: "checkout",
        method: "card",
        amount_usd: 5,
      })
    })
  })

  it.each(["pending redirect", "setup failure", "redirect failure"])(
    "keeps billing setup guarded through %s",
    async (mode) => {
      const assign = vi.fn()
      if (mode === "redirect failure")
        assign.mockImplementation(() => {
          throw new Error("Navigation failed")
        })
      vi.stubGlobal(
        "window",
        new Proxy(window, {
          get(target, key, receiver) {
            if (key === "location") return { assign }
            return Reflect.get(target, key, receiver)
          },
        })
      )
      mocks.startTokenCheckout.mockRejectedValue(
        Object.assign(new Error("Profile incomplete"), {
          payload: { code: "billing_details_required" },
        })
      )
      if (mode === "setup failure")
        mocks.setupCreditFunding.mockRejectedValue(
          new Error("Setup unavailable")
        )
      else
        mocks.setupCreditFunding.mockResolvedValue({
          url: "https://checkout.stripe.com/test-setup",
        })
      render(() => <CreditTopUpCard />)
      fireEvent.click(screen.getByRole("button", { name: /Buy credits/i }))
      flush()
      const prepare = await screen.findByRole("button", {
        name: "Prepare billing details",
      })
      fireEvent.click(prepare)
      flush()
      await waitFor(() =>
        expect(mocks.setupCreditFunding).toHaveBeenCalledOnce()
      )
      await flushPromises()
      if (mode === "pending redirect") {
        expect(assign).toHaveBeenCalledWith(
          "https://checkout.stripe.com/test-setup"
        )
        const opening = screen.getByRole("button", { name: "Opening checkout" })
        expect(opening).toBeDisabled()
        fireEvent.click(opening)
        flush()
        fireEvent.click(prepare)
        flush()
        expect(mocks.setupCreditFunding).toHaveBeenCalledOnce()
        expect(mocks.startTokenCheckout).toHaveBeenCalledOnce()
      } else if (mode === "setup failure") {
        await waitFor(() => expect(prepare).toBeEnabled())
      } else {
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: /Buy credits/i })
          ).toBeEnabled()
        )
      }
    }
  )
  it("keeps checkout available when the page owns the balance display", () => {
    render(() => <CreditTopUpCard showBalance={false} />)

    expect(screen.queryByText("Current balance")).toBeNull()
    expect(screen.getByLabelText("Pack price (USD)")).toHaveValue(5)
    expect(screen.getByRole("button", { name: /Buy credits/i })).toBeEnabled()
  })
  it("keeps org checkout available when the personal profile query fails", () => {
    mocks.userQuery.isError = true
    const view = render(() => <CreditTopUpCard companyId="funded-org" />)
    expect(screen.queryByText("Balance unavailable")).toBeNull()
    expect(screen.getByRole("button", { name: /Buy credits/i })).toBeEnabled()
    view.unmount()
    render(() => <CreditTopUpCard />)
    expect(screen.getByText("Balance unavailable")).toBeTruthy()
    expect(screen.getByRole("button", { name: /Buy credits/i })).toBeDisabled()
  })
  it("uses the org scope for a local credit purchase without displaying the owner's balance", async () => {
    render(() => <CreditTopUpCard companyId="funded-org" />)
    expect(screen.queryByText("Current balance")).toBeNull()
    expect(mocks.startTokenCheckout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Buy credits/i }))
    flush()
    await waitFor(() =>
      expect(mocks.startTokenCheckout).toHaveBeenCalledExactlyOnceWith(
        5,
        "funded-org"
      )
    )
  })

  it("blocks web checkout below the $5 minimum top-up amount", () => {
    render(() => <CreditTopUpCard />)

    fireEvent.input(screen.getByLabelText("Pack price (USD)"), {
      target: { value: "4" },
    })
    flush()

    expect(
      screen.getByText("Enter a whole-dollar amount of at least $5.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("credit-top-up-fee-summary")).toBeNull()
    expect(screen.getByRole("button", { name: /Buy credits/i })).toBeDisabled()
    expect(mocks.startTokenCheckout).not.toHaveBeenCalled()
  })

  it("blocks web checkout above the $999,999 maximum before cent precision overflows", () => {
    render(() => <CreditTopUpCard />)

    fireEvent.input(screen.getByLabelText("Pack price (USD)"), {
      target: { value: String(Number.MAX_SAFE_INTEGER) },
    })
    flush()

    expect(
      screen.getByText("Enter a whole-dollar amount of at most $999,999.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("credit-top-up-fee-summary")).toBeNull()
    expect(screen.getByRole("button", { name: /Buy credits/i })).toBeDisabled()
    expect(mocks.startTokenCheckout).not.toHaveBeenCalled()
  })

  it("keeps organization iOS top-ups out of the personal Apple purchase flow", () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    render(() => <CreditTopUpCard companyId="org-1" />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Org credit purchases are available in the web billing controls."
    )
    expect(
      screen.queryByRole("button", { name: /Purchase with Apple/i })
    ).toBeNull()
    expect(mocks.purchaseRevenueCatCreditProduct).not.toHaveBeenCalled()
    expect(mocks.startTokenCheckout).not.toHaveBeenCalled()
  })

  it("purchases native iOS credit packs through RevenueCat and refreshes balance", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.purchaseRevenueCatCreditProduct.mockResolvedValue({
      productIdentifier: "ditto_credits_10",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
      transactionIdentifier: "txn_1",
    })
    mocks.refreshRevenueCatCreditPurchase.mockResolvedValue({
      alreadyProcessed: false,
      balance: 0,
      creditedTokens: 10_000_000_000,
      testBalance: 10_000_000_000,
    })
    mocks.userQuery.refetch.mockResolvedValue({
      data: { balance: 0, testBalance: 10_000_000_000 },
    })

    render(() => <CreditTopUpCard />)

    // App Store packs can cost less than the web minimum, so iOS names none.
    expect(
      screen.getByText(/^A one-time purchase\. It does not start/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/from \$5/)).toBeNull()
    expect(screen.queryByText("$10 credit pack")).not.toBeInTheDocument()
    expect(screen.getByText("Credit pack")).toBeInTheDocument()
    expect(screen.getByText("$9.99")).toBeInTheDocument()
    expect(screen.getAllByText("10.000B credits")).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /10\.000B credits/i }))
    flush()
    expect(mocks.purchaseRevenueCatCreditProduct).not.toHaveBeenCalled()

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()

    await waitFor(() => {
      expect(mocks.purchaseRevenueCatCreditProduct).toHaveBeenCalledWith(
        "user-1",
        "ditto_credits_10"
      )
    })
    expect(mocks.refreshRevenueCatCreditPurchase).toHaveBeenCalledWith({
      productIdentifier: "ditto_credits_10",
      transactionIdentifier: "txn_1",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
    })
    await waitFor(() => {
      expect(mocks.userQuery.refetch).toHaveBeenCalledOnce()
    })
    expect(mocks.toast.info).toHaveBeenCalledWith(
      "Purchase received. Confirming credits."
    )
    expect(mocks.toast.success).toHaveBeenCalledWith("Credits added")
  })

  it("retries native iOS credit refresh while RevenueCat catches up", async () => {
    vi.useFakeTimers()
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.purchaseRevenueCatCreditProduct.mockResolvedValue({
      productIdentifier: "ditto_credits_10",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
      transactionIdentifier: "txn_1",
    })
    mocks.refreshRevenueCatCreditPurchase
      .mockRejectedValueOnce(
        Object.assign(
          new Error("HTTP 409: RevenueCat transaction was not found"),
          {
            payload: { code: "revenuecat_transaction_pending" },
          }
        )
      )
      .mockResolvedValueOnce({
        alreadyProcessed: false,
        balance: 10_000_000_000,
        creditedTokens: 10_000_000_000,
      })
    mocks.userQuery.refetch.mockResolvedValue({
      data: { balance: 10_000_000_000 },
    })

    render(() => <CreditTopUpCard />)

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()

    await flushPromises()

    expect(mocks.refreshRevenueCatCreditPurchase).toHaveBeenCalledTimes(1)
    expect(mocks.userQuery.refetch).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1250)
    await flushPromises()

    expect(mocks.refreshRevenueCatCreditPurchase).toHaveBeenCalledTimes(2)
    expect(mocks.userQuery.refetch).toHaveBeenCalledOnce()
    expect(mocks.toast.info).toHaveBeenCalledWith(
      "Purchase received. Confirming credits."
    )
    expect(mocks.toast.success).toHaveBeenCalledWith("Credits added")
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it("shows a completed-purchase error when native credit confirmation fails", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.purchaseRevenueCatCreditProduct.mockResolvedValue({
      productIdentifier: "ditto_credits_10",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
      transactionIdentifier: "txn_1",
    })
    mocks.refreshRevenueCatCreditPurchase.mockRejectedValue(
      new Error("HTTP 400: unable to confirm")
    )

    render(() => <CreditTopUpCard />)

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Apple completed the purchase, but Ditto could not confirm the credits yet. Open Billing settings again in a moment."
      )
    })
    expect(mocks.toast.info).toHaveBeenCalledWith(
      "Purchase received. Confirming credits."
    )
    expect(mocks.userQuery.refetch).not.toHaveBeenCalled()
  })

  it("does not retry a completed purchase owned by another Ditto account", async () => {
    vi.useFakeTimers()
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.purchaseRevenueCatCreditProduct.mockResolvedValue({
      productIdentifier: "ditto_credits_10",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
      transactionIdentifier: "txn_1",
    })
    mocks.refreshRevenueCatCreditPurchase.mockRejectedValue(
      Object.assign(new Error("HTTP 409: receipt belongs to another account"), {
        payload: { code: "revenuecat_ownership_conflict" },
      })
    )

    render(() => <CreditTopUpCard />)

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()
    await flushPromises()

    expect(mocks.refreshRevenueCatCreditPurchase).toHaveBeenCalledOnce()
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Apple completed the purchase, but this receipt is linked to another Ditto account. No Ditto credits were added. Sign in to the original Ditto account or contact support."
    )

    await vi.advanceTimersByTimeAsync(5000)
    expect(mocks.refreshRevenueCatCreditPurchase).toHaveBeenCalledOnce()
    expect(mocks.userQuery.refetch).not.toHaveBeenCalled()
  })

  it("shows a completed-purchase error when native credit balance does not increase", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.purchaseRevenueCatCreditProduct.mockResolvedValue({
      productIdentifier: "ditto_credits_10",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
      transactionIdentifier: "txn_1",
    })
    mocks.refreshRevenueCatCreditPurchase.mockResolvedValue({
      alreadyProcessed: false,
      balance: 0,
      creditedTokens: 10_000_000_000,
      testBalance: 0,
    })
    mocks.userQuery.refetch.mockResolvedValue({
      data: { balance: 0, testBalance: 0 },
    })

    render(() => <CreditTopUpCard />)

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()

    await waitFor(() => {
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Apple completed the purchase, but Ditto could not confirm the credits yet. Open Billing settings again in a moment."
      )
    })
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it("shows a cancellation message when native credit purchase is not completed", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.isRevenueCatPurchaseCancelled.mockReturnValue(true)
    mocks.revenueCatPurchaseErrorSummary.mockReturnValue(
      "Store reported purchase cancelled (code 1)."
    )
    mocks.purchaseRevenueCatCreditProduct.mockRejectedValue({
      code: "1",
      userCancelled: true,
    })

    render(() => <CreditTopUpCard />)

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()

    await waitFor(() => {
      expect(mocks.toast.info).toHaveBeenCalledWith(
        "Purchase was not completed. Store reported purchase cancelled (code 1)."
      )
    })
    expect(mocks.refreshRevenueCatCreditPurchase).not.toHaveBeenCalled()
    expect(mocks.userQuery.refetch).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it("does not leave native iOS stuck on skeleton when no credit packs are configured", () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.packsQuery.data = { packs: [] }
    mocks.productsQuery.data = []
    mocks.productsQuery.isPending = true

    render(() => <CreditTopUpCard />)

    expect(
      screen.getByText("Credit packs are not available right now.")
    ).toBeInTheDocument()
    expect(screen.queryByText("$10 credit pack")).not.toBeInTheDocument()
  })

  it("tells Android org admins to use the web billing controls", () => {
    mocks.isNative = true
    mocks.isNativeIOS = false
    render(() => <CreditTopUpCard companyId="org-1" />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Org credit purchases are available in the web billing controls."
    )
    expect(
      screen.queryByRole("link", { name: /Buy credits on web/i })
    ).toBeNull()
    expect(mocks.startTokenCheckout).not.toHaveBeenCalled()
  })

  it("keeps other native platforms on the web handoff", () => {
    mocks.isNative = true
    mocks.isNativeIOS = false

    render(() => <CreditTopUpCard />)

    expect(
      screen.getByRole("link", { name: /Buy credits on web/i })
    ).toHaveAttribute(
      "href",
      "https://assistant.heyditto.ai/login?redirect=%2F%3FopenModal%3Dsettings%26openTab%3Dusage"
    )
  })
})
