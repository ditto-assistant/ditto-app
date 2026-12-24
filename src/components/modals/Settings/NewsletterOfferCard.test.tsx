import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import NewsletterOfferCard from "./NewsletterOfferCard"
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  claim: vi.fn(),
  notify: vi.fn(),
  plan: vi.fn(),
  native: false,
  verified: true,
  signedIn: true,
  provider: "password",
  search: "?offer=newsletter-20",
  uid: "reader",
}))
vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ search: mocks.search }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () =>
      mocks.signedIn
        ? {
            uid: mocks.uid,
            email: "reader@example.com",
            emailVerified: mocks.verified,
            providerData: [{ providerId: mocks.provider }],
          }
        : null,
  }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/api/newsletterOffer", () => ({
  getNewsletterOffer: mocks.get,
  claimNewsletterOffer: mocks.claim,
}))
vi.mock("@/api/resourceSubscriptions", () => ({
  getResourceSubscription: mocks.plan,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notify }))
function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <NewsletterOfferCard />
    </QueryClientProvider>
  ))
  return client
}
beforeEach(() => {
  mocks.uid = "reader"
  mocks.native = false
  mocks.verified = true
  mocks.signedIn = true
  mocks.provider = "password"
  mocks.search = "?offer=newsletter-20"
  mocks.get
    .mockReset()
    .mockResolvedValue({ available: true, eligible: true, claimed: false })
  mocks.notify.mockReset()
  mocks.claim.mockReset().mockResolvedValue({ applied: true })
  mocks.plan.mockReset().mockResolvedValue({
    status: "none",
    legacy: false,
    planKey: "free",
    price: { interval: "month" },
  })
})
describe("newsletter offer", () => {
  it.each(["sign-out", "account-switch"])(
    "suppresses an old claim error after %s",
    async (change) => {
      let fail!: (error: Error) => void
      mocks.claim.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject
          })
      )
      const client = show()
      const button = await screen.findByRole("button", {
        name: "Continue with monthly Plus",
      })
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      flush()
      await waitFor(() => expect(mocks.claim).toHaveBeenCalledOnce())
      if (change === "sign-out") mocks.signedIn = false
      else mocks.uid = "incoming"
      fail(new Error("old account claim failed"))
      await waitFor(() =>
        expect(client.getMutationCache().getAll()[0].state.status).toBe("error")
      )
      expect(mocks.notify).not.toHaveBeenCalled()
    }
  )
  it("refreshes only the claiming actor's billing after an applied inline discount", async () => {
    const client = show()
    client.setQueryDefaults(["billingResources"], { gcTime: Infinity })
    client.setQueryData(["billingResources", "reader", "personal"], {
      current: true,
    })
    client.setQueryData(["billingResources", "other", "personal"], {
      other: true,
    })
    const button = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.plan).toHaveBeenCalledTimes(2))
    expect(
      client.getQueryState(["billingResources", "reader", "personal"])
        ?.isInvalidated
    ).toBe(true)
    expect(
      client.getQueryState(["billingResources", "other", "personal"])
        ?.isInvalidated
    ).toBe(false)
    await screen.findByText("Your discount has already been applied.")
  })
  it("shares the active personal subscription observer and its updates", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    function SubscriptionObserver() {
      const plan = useQuery(() => ({
        queryKey: ["resourceSubscription", "reader", "personal"],
        queryFn: mocks.plan,
        staleTime: 15_000,
      }))
      return (
        <div data-testid="shared-plan">
          {plan.isSuccess ? plan.data.status : ""}
        </div>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <SubscriptionObserver />
        <NewsletterOfferCard />
      </QueryClientProvider>
    ))
    const action = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(action).toBeEnabled())
    expect(mocks.plan).toHaveBeenCalledOnce()
    client.setQueryData(["resourceSubscription", "reader", "personal"], {
      status: "past_due",
      legacy: false,
      planKey: "solo",
      price: { interval: "month" },
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Continue with monthly Plus" })
      ).toBeNull()
    )
    expect(screen.getByTestId("shared-plan")).toHaveTextContent("past_due")
    expect(
      client.getQueryData(["newsletterOfferSubscription", "reader"])
    ).toBeUndefined()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
  it("does not redeem on a page load; requires explicit plan action", async () => {
    show()
    const button = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(button).toBeEnabled())
    expect(mocks.claim).not.toHaveBeenCalled()
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.claim).toHaveBeenCalledTimes(1))
    expect(mocks.claim).toHaveBeenCalledWith("solo")
    await screen.findByText("Your discount has already been applied.")
  })
  it("reports an unapplied claim while still refreshing authoritative eligibility", async () => {
    mocks.claim.mockResolvedValue({ applied: false })
    show()
    const button = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    expect(
      screen.queryByText("Your discount has already been applied.")
    ).toBeNull()
  })
  it.each([
    "javascript:alert(1)",
    "data:text/html,script",
    "http://checkout.example.test",
    "not a URL",
  ])(
    "rejects an unsafe checkout response %s before navigation",
    async (url) => {
      mocks.claim.mockResolvedValue({ applied: false, url })
      const previousLocation = window.location.href
      show()
      const button = await screen.findByRole("button", {
        name: "Continue with monthly Plus",
      })
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      flush()
      await waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce())
      expect(window.location.href).toBe(previousLocation)
      expect(
        screen.queryByText("Your discount has already been applied.")
      ).toBeNull()
    }
  )
  it("does not render plan actions while subscription eligibility is unresolved", async () => {
    mocks.plan.mockImplementation(() => new Promise(() => {}))
    show()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledOnce())
    expect(
      screen.queryByRole("button", { name: "Continue with monthly Plus" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Continue with monthly Pro" })
    ).toBeNull()
  })
  it("does not render plan actions after subscription lookup fails", async () => {
    mocks.plan.mockRejectedValue(new Error("subscription unavailable"))
    show()
    await screen.findByRole("alert")
    expect(
      screen.queryByRole("button", { name: "Continue with monthly Plus" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Continue with monthly Pro" })
    ).toBeNull()
  })
  it("keeps signed-out users inert without telling them to verify an absent email", () => {
    mocks.signedIn = false
    show()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.plan).not.toHaveBeenCalled()
  })
  it("allows OAuth users under the app's existing verification policy", async () => {
    mocks.verified = false
    mocks.provider = "google.com"
    show()
    const button = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(button).toBeEnabled())
    expect(screen.queryByRole("alert")).toBeNull()
    expect(mocks.get).toHaveBeenCalledTimes(1)
  })
  it("refreshes expired eligibility even when a claim is not applied", async () => {
    mocks.claim.mockResolvedValue({ applied: false })
    mocks.get
      .mockResolvedValueOnce({
        available: true,
        eligible: true,
        claimed: false,
      })
      .mockResolvedValue({ available: false, eligible: false, claimed: false })
    show()
    const button = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await screen.findByText(/This offer is unavailable for this account/)
    expect(button).toBeDisabled()
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })
  it.each(["past_due", "unpaid", "incomplete", "canceled"])(
    "holds an existing %s subscription instead of opening another checkout",
    async (status) => {
      mocks.plan.mockResolvedValue({
        status,
        legacy: false,
        planKey: "solo",
        price: { interval: "month" },
      })
      show()
      await screen.findByText(/separate plan review/)
      expect(
        screen.queryByRole("button", { name: "Continue with monthly Plus" })
      ).toBeNull()
    }
  )
  it("requires verified email before checking or redeeming", () => {
    mocks.verified = false
    show()
    expect(screen.getByRole("alert")).toHaveTextContent("Verify the email")
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
  it("does not create a second subscription for an active plan", async () => {
    mocks.plan.mockResolvedValue({
      status: "active",
      legacy: false,
      planKey: "pro",
      price: { interval: "month" },
    })
    show()
    const button = await screen.findByRole("button", {
      name: "Apply my 20% discount",
    })
    await waitFor(() => expect(button).toBeEnabled())
    expect(
      screen.queryByRole("button", { name: "Continue with monthly Plus" })
    ).toBeNull()
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.claim).toHaveBeenCalledWith("pro"))
  })
  it("keeps unsupported annual and legacy subscriptions held", async () => {
    mocks.plan.mockResolvedValue({
      status: "active",
      legacy: true,
      planKey: "solo",
      price: { interval: "year" },
    })
    show()
    await screen.findByText(/separate plan review/)
    expect(
      screen.queryByRole("button", { name: "Apply my 20% discount" })
    ).toBeNull()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
  it("keeps absent offers and native store billing inert", () => {
    mocks.native = true
    show()
    expect(screen.queryByTestId("newsletter-offer")).toBeNull()
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.plan).not.toHaveBeenCalled()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
})
