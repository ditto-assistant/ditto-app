import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import NewsletterOfferCard from "./NewsletterOfferCard"
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  claim: vi.fn(),
  plan: vi.fn(),
  native: false,
  verified: true,
  signedIn: true,
  provider: "password",
  search: "?offer=newsletter-20",
}))
vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ search: mocks.search }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () =>
      mocks.signedIn
        ? {
            uid: "reader",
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
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <NewsletterOfferCard />
    </QueryClientProvider>
  ))
}
beforeEach(() => {
  mocks.native = false
  mocks.verified = true
  mocks.signedIn = true
  mocks.provider = "password"
  mocks.search = "?offer=newsletter-20"
  mocks.get
    .mockReset()
    .mockResolvedValue({ available: true, eligible: true, claimed: false })
  mocks.claim.mockReset().mockResolvedValue({ applied: true })
  mocks.plan.mockReset().mockResolvedValue({
    status: "none",
    legacy: false,
    planKey: "free",
    price: { interval: "month" },
  })
})
describe("newsletter offer", () => {
  it("does not redeem on a page load; requires explicit plan action", async () => {
    show()
    const button = await screen.findByRole("button", {
      name: "Continue with monthly Plus",
    })
    await waitFor(() => expect(button).toBeEnabled())
    expect(mocks.claim).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(mocks.claim).toHaveBeenCalledTimes(1))
    expect(mocks.claim).toHaveBeenCalledWith("solo", expect.anything())
    await screen.findByText("Your discount has already been applied.")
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
        screen.getByRole("button", { name: "Continue with monthly Plus" })
      ).toBeDisabled()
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
    await waitFor(() =>
      expect(mocks.claim).toHaveBeenCalledWith("pro", expect.anything())
    )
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
      screen.getByRole("button", { name: "Apply my 20% discount" })
    ).toBeDisabled()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
  it("keeps absent offers and native store billing inert", () => {
    mocks.native = true
    show()
    expect(screen.queryByTestId("newsletter-offer")).toBeNull()
    expect(mocks.get).not.toHaveBeenCalled()
  })
})
