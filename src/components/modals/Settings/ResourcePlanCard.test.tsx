import { flush } from "solid-js"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ResourcePlanCard from "./ResourcePlanCard"
import {
  plansFixture,
  resourcesFixture,
  subscriptionFixture,
} from "./resourceBilling.test.fixtures"

const mocks = vi.hoisted(() => ({
  location: vi.fn(() => window.location),
  plans: vi.fn(),
  handoff: vi.fn(),
  resources: vi.fn(),
  subscription: vi.fn(),
  preview: vi.fn(),
  confirm: vi.fn(),
  checkout: vi.fn(),
  hostedCheckout: vi.fn(),
  checkoutPreview: vi.fn(),
  payg: vi.fn(),
  paygPreview: vi.fn(),
  paygCheckout: vi.fn(),
  fundingSetup: vi.fn(),
  assign: vi.fn(),
  native: false,
  members: [] as Array<{ userUid: string; name: string; status: string }>,
}))
vi.mock("@solidjs/router", () => ({ useLocation: mocks.location }))
vi.mock("@/simulator/demoHandoff", () => ({ showDemoHandoff: mocks.handoff }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/hooks/useCompanies", () => ({
  useCompanyMembers: () => ({
    isSuccess: true,
    isError: false,
    data: { members: mocks.members },
  }),
}))
vi.mock("@/api/billingResources", async (original) => ({
  ...(await original<typeof import("@/api/billingResources")>()),
  getBillingPlans: mocks.plans,
  getBillingResources: mocks.resources,
}))
vi.mock("@/api/resourceSubscriptions", () => ({
  getResourceSubscription: mocks.subscription,
  previewSubscriptionChange: mocks.preview,
  confirmSubscriptionChange: mocks.confirm,
  startResourceCheckout: mocks.checkout,
  startHostedSubscription: mocks.hostedCheckout,
  previewResourceCheckout: mocks.checkoutPreview,
  assignOrgSeat: mocks.assign,
}))
vi.mock("@/api/payg", async (original) => ({
  ...(await original<typeof import("@/api/payg")>()),
  getPayg: mocks.payg,
  previewPaygDeposit: mocks.paygPreview,
  startPaygCheckout: mocks.paygCheckout,
}))
vi.mock("@/api/buyTokens", () => ({ setupCreditFunding: mocks.fundingSetup }))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))

function renderCard(
  companyId?: string,
  canManage = true,
  onCatalogReady?: (enabled: boolean) => void
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <ResourcePlanCard
        companyId={companyId}
        canManage={canManage}
        onCatalogReady={onCatalogReady}
      />
    </QueryClientProvider>
  ))
  return { ...view, client }
}
// Free and Flex are unified into one Pay as you go choice.
const FREE_TIER = "Pay as you go"
const FLEX_REVIEW = "Pay as you go"
async function choosePlan(name: "Flex" | "Plus" | "Pro") {
  const label = name === "Flex" ? FREE_TIER : name
  const choices = await screen.findByRole("radiogroup", {
    name: "Choose a Ditto plan",
  })
  fireEvent.click(
    within(choices).getByRole("radio", {
      name: label,
    })
  )
  flush()
  await screen.findByRole("heading", {
    name: `Review ${name === "Flex" ? FLEX_REVIEW : name}`,
  })
}
const quote = {
  amountDueCents: 2150,
  currency: "usd",
  effectiveAt: "2026-11-01T00:00:00Z",
  planKey: "solo",
  paidSeats: 1,
  interval: "month",
  effective: "renewal",
  prorationDate: 1790812800,
  quoteId: "bound-quote",
}

describe("resource plans and voluntary migrations", () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    mocks.handoff.mockReset()
    mocks.native = false
    sessionStorage.clear()
    mocks.fundingSetup
      .mockReset()
      .mockRejectedValue(new Error("Setup test does not navigate"))
    mocks.members = []
    mocks.plans.mockReset().mockResolvedValue(plansFixture())
    mocks.resources.mockReset().mockResolvedValue(resourcesFixture())
    mocks.subscription.mockReset().mockResolvedValue(subscriptionFixture())
    mocks.preview.mockReset().mockResolvedValue(quote)
    mocks.confirm.mockReset().mockResolvedValue({
      subscription: subscriptionFixture({
        pendingChange: {
          planKey: "solo",
          paidSeats: 1,
          effectiveAt: quote.effectiveAt,
        },
      }),
    })
    mocks.checkout.mockReset()
    mocks.hostedCheckout
      .mockReset()
      .mockRejectedValue(new Error("Stripe handoff test does not navigate"))
    mocks.checkoutPreview.mockReset()
    mocks.payg.mockReset().mockResolvedValue({
      purchaseType: "deposit",
      depositAmountCents: 500,
      activated: false,
      creditUnits: 0,
      available: true,
    })
    mocks.paygCheckout
      .mockReset()
      .mockRejectedValue(new Error("Payment test does not navigate"))
    mocks.paygPreview.mockReset().mockResolvedValue({
      quoteId: "payg-bound-quote",
      currency: "usd",
      depositAmountCents: 500,
      grossCents: 500,
      feeReserveCents: 0,
      creditUnits: 5000000000,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    })
    mocks.assign.mockReset()
  })
  it.each([
    ["pending", undefined],
    ["failed", undefined],
    ["pending", "org-1"],
    ["failed", "org-1"],
  ])(
    "blocks plan actions with a %s wallet snapshot for %s",
    async (state, companyId) => {
      if (state === "pending")
        mocks.resources.mockImplementation(() => new Promise(() => {}))
      else mocks.resources.mockRejectedValue(new Error("wallet unavailable"))
      renderCard(companyId)
      if (!companyId) await choosePlan("Plus")
      await screen.findByText(/Current legacy subscription/)
      const preview = await screen.findByRole("button", {
        name: "Preview plan change",
      })
      expect(preview).toBeDisabled()
      fireEvent.click(preview)
      flush()
      expect(mocks.preview).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
    }
  )
  it("blocks Flex preview until the wallet snapshot is available", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.resources.mockImplementation(() => new Promise(() => {}))
    renderCard()
    await choosePlan("Flex")
    const preview = await screen.findByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(mocks.payg).toHaveBeenCalled())
    expect(preview).toBeDisabled()
    fireEvent.click(preview)
    flush()
    expect(mocks.paygPreview).not.toHaveBeenCalled()
  })
  it("blocks confirmation if the wallet read fails after a quote was previewed", async () => {
    const { client } = renderCard()
    await choosePlan("Plus")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    const confirm = await screen.findByRole("button", {
      name: "Confirm and continue",
    })
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    expect(confirm).toBeEnabled()
    mocks.resources.mockRejectedValue(new Error("wallet refresh unavailable"))
    await client.refetchQueries({
      queryKey: ["billingResources", "me", "personal"],
    })
    await waitFor(() => expect(confirm).toBeDisabled())
    fireEvent.click(confirm)
    flush()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it.each(["free", "solo", "pro"])(
    "shows the authoritative current %s plan without relying on a legacy profile status",
    async (key) => {
      const catalog = plansFixture()
      const plan = catalog.plans.find((item) => item.planKey === key)!
      mocks.plans.mockResolvedValue(catalog)
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          legacy: false,
          planKey: key,
          status: key === "free" ? "none" : "active",
          price: {
            amountCents: plan.monthlyAmountCents,
            currency: "usd",
            interval: "month",
          },
          paidSeats: plan.includedSeats ?? 1,
        })
      )
      mocks.resources.mockResolvedValue(
        resourcesFixture({
          planKey: key,
          planName: plan.name,
          planVersion: plan.planVersion,
          billingModel: "flexible_credits",
          purchaseType: plan.purchaseType,
        })
      )
      renderCard()
      const currentLabel =
        key === "free" ? FREE_TIER : key === "solo" ? "Plus" : "Pro"
      const titles = await screen.findAllByText(currentLabel, {
        selector: "p > span",
      })
      const title = titles[0]!
      expect(title.closest("p")).toHaveTextContent(
        key === "free"
          ? "No recurring subscription"
          : `$${(plan.monthlyAmountCents / 100).toFixed(2)}`
      )
      expect(screen.queryByText("Current legacy subscription")).toBeNull()
      const choices = screen.getByRole("radiogroup", {
        name: "Choose a Ditto plan",
      })
      expect(
        within(choices).getByRole("radio", { name: currentLabel })
      ).toHaveTextContent("Manage")
    }
  )
  it("keeps retired legacy checkout unavailable on catalog failure and offers an explicit retry", async () => {
    const onCatalogReady = vi.fn()
    mocks.plans
      .mockRejectedValueOnce(new Error("catalog unavailable"))
      .mockResolvedValue(plansFixture())
    renderCard(undefined, true, onCatalogReady)
    await screen.findByRole("alert")
    expect(onCatalogReady).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    await waitFor(() => expect(onCatalogReady).toHaveBeenCalledWith(true))
    expect(onCatalogReady).not.toHaveBeenCalledWith(false)
    expect(mocks.checkout).not.toHaveBeenCalled()
  })
  it("keeps an unreadable legacy subscription price distinct from a free price", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        price: { available: false, amountCents: 0, currency: "", interval: "" },
      })
    )
    renderCard()
    await choosePlan("Plus")
    expect(await screen.findByText(/Price unavailable/)).toBeTruthy()
    expect(
      screen.getByText(/Current legacy subscription/)
    ).not.toHaveTextContent("$0.00")
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeEnabled()
  })
  it("keeps the licensed-seat count when a subscription has no plan name", async () => {
    mocks.resources.mockResolvedValue(resourcesFixture({ planName: "" }))
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "",
        includedSeats: 4,
        paidSeats: 4,
      })
    )
    renderCard()
    expect(await screen.findByText(/4 total licensed seats/)).toBeTruthy()
    // The name/price line stays hidden rather than reading "· Price ...".
    expect(screen.queryByText(/Current legacy subscription/)).toBeNull()
  })
  it("selects Pro with its four included seats for an owner-funded org", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        billingModel: "flexible_credits",
        ownerFunded: true,
        fundingOwnerUID: "me",
      })
    )
    renderCard("org-1")
    await waitFor(() =>
      expect(screen.getByLabelText("Total licensed seats")).toHaveValue(4)
    )
    expect(screen.queryByLabelText("New plan")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeEnabled()
  })
  it.each(["expired", "mismatched"])(
    "explains a %s quote and allows another preview",
    async (kind) => {
      mocks.preview.mockResolvedValue({
        ...quote,
        ...(kind === "expired"
          ? { expiresAt: new Date(Date.now() - 1000).toISOString() }
          : { planKey: "pro" }),
      })
      renderCard()
      await choosePlan("Plus")
      fireEvent.click(
        await screen.findByRole("button", { name: "Preview plan change" })
      )
      flush()
      const confirm = await screen.findByRole("button", {
        name: "Confirm and continue",
      })
      fireEvent.click(screen.getByRole("checkbox"))
      flush()
      fireEvent.click(confirm)
      flush()
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Preview the plan change again"
      )
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(
        screen.getByRole("button", { name: "Preview plan change" })
      ).toBeEnabled()
    }
  )
  it("hides a proposed price when the requested seats cannot form a valid change", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    renderCard()
    await choosePlan("Pro")
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toBeTruthy()
    fireEvent.input(screen.getByLabelText("Total licensed seats"), {
      target: { value: "0" },
    })
    flush()
    expect(
      screen.queryByRole("region", { name: "Pro pricing summary" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
  })
  it("offers Pay as you go, Plus and Pro cards with credit-first copy and selects Pro's four included seats", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        planKey: "free",
        purchaseType: "free",
        status: "active",
      })
    )
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    expect(within(choices).getAllByRole("radio")).toHaveLength(3)
    expect(within(choices).getByText(FREE_TIER)).toBeTruthy()
    expect(within(choices).getByText("Plus")).toBeTruthy()
    const [payg, plus, pro] = within(choices).getAllByRole("radio")
    expect(payg).toHaveAccessibleName("Pay as you go")
    expect(plus).toHaveAccessibleName("Plus")
    expect(pro).toHaveAccessibleName("Pro")
    expect(payg).toHaveAccessibleDescription(
      /^Current plan \$0\s?\/ month Start free .* included for free\.$/
    )
    expect(plus).toHaveAccessibleDescription(
      /^\$19\s?\/ month Monthly usage included .* higher limits\.$/
    )
    expect(pro).toHaveAccessibleDescription(/^\$97\s?\/ month 6× .* models\.$/)
    expect(payg).toHaveTextContent("$0/ month")
    expect(payg).toHaveTextContent("Start free · Optional 5B starter pack ($5)")
    expect(payg).toHaveTextContent(
      "Slack, Telegram and one review at a time are included for free"
    )
    expect(plus).toHaveTextContent("$19/ monthMonthly usage included")
    expect(pro).toHaveTextContent("$97/ month6× the monthly usage of Plus")
    expect(pro).toHaveTextContent("4 seats included (extra seats $25/mo each)")
    expect(choices).not.toHaveTextContent(/top-up|deposit|\.00/)
    expect(screen.queryByText(/1B credits = \$1/)).toBeNull()
    fireEvent.click(within(choices).getByRole("radio", { name: /Pro/ }))
    flush()
    expect(screen.getByLabelText("Total licensed seats")).toHaveValue(4)
    expect(screen.getByRole("heading", { name: "Review Pro" })).toBeTruthy()
    expect(
      screen.getByRole("radiogroup", { name: "Choose a Ditto plan" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Flex pricing summary" })
    ).toBeNull()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })
  it("shows only the deposit flow after choosing Flex", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    fireEvent.click(
      within(choices).getByRole("radio", {
        name: FREE_TIER,
      })
    )
    flush()
    expect(screen.queryByLabelText("New plan")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Confirm and continue" })
    ).not.toBeInTheDocument()
    const previewDeposit = screen.getByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(previewDeposit).toBeEnabled())
    fireEvent.click(previewDeposit)
    flush()
    await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledOnce())
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("keeps choices mounted and focus stable while switching Flex, Plus and Pro", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    await screen.findByRole("heading", { name: "Choose a plan" })
    const choices = screen.getByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const buttons = within(choices).getAllByRole("radio")
    expect(screen.queryByRole("region", { name: /pricing summary/ })).toBeNull()
    const announcement = screen.getByRole("status")
    expect(announcement).toBeEmptyDOMElement()
    const scroll = vi.spyOn(window, "scrollTo")
    for (const [name, review] of [
      [FREE_TIER, FLEX_REVIEW],
      ["Pro", "Pro"],
      ["Plus", "Plus"],
      [FREE_TIER, FLEX_REVIEW],
    ]) {
      const button = within(choices).getByRole("radio", {
        name: name,
      })
      button.focus()
      fireEvent.click(button)
      flush()
      await screen.findByRole("heading", { name: `Review ${review}` })
      expect(screen.getAllByRole("status")).toContain(announcement)
      expect(announcement).toHaveTextContent(`Review ${review}`)
      expect(document.activeElement).toBe(button)
      expect(button).toHaveAttribute("aria-checked", "true")
      expect(within(choices).getAllByRole("radio")).toEqual(buttons)
      expect(
        within(choices)
          .getAllByRole("radio")
          .filter((button) => button.getAttribute("aria-checked") === "true")
      ).toHaveLength(1)
    }
    expect(scroll).not.toHaveBeenCalled()
    scroll.mockRestore()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
    expect(
      screen.queryByRole("region", { name: "Pro pricing summary" })
    ).toBeNull()
  })
  it("supports exclusive radio choices with arrow, Home and End navigation without moving the page", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    const group = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const options = within(group).getAllByRole("radio")
    expect(options.map((option) => option.tabIndex)).toEqual([0, -1, -1])
    options[0].focus()
    for (const [key, next] of [
      ["ArrowRight", 1],
      ["End", 2],
      ["Home", 0],
      ["ArrowLeft", 2],
    ] as const) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      })
      document.activeElement!.dispatchEvent(event)
      flush()
      expect(event.defaultPrevented).toBe(true)
      expect(options[next]).toHaveFocus()
      expect(options[next]).toHaveAttribute("aria-checked", "true")
      expect(options.filter((option) => option.tabIndex === 0)).toEqual([
        options[next],
      ])
      expect(within(group).getAllByRole("radio")).toEqual(options)
    }
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps Pro's drafted seats and bound quote when clicking its selected choice again", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "active",
        planKey: "pro",
        paidSeats: 4,
      })
    )
    mocks.preview.mockResolvedValue({ ...quote, planKey: "pro", paidSeats: 6 })
    renderCard()
    await choosePlan("Pro")
    fireEvent.input(screen.getByLabelText("Total licensed seats"), {
      target: { value: "6" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    flush()
    await screen.findByText(/Quoted amount due/)
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    await choosePlan("Pro")
    expect(screen.getByLabelText("Total licensed seats")).toHaveValue(6)
    expect(screen.getByRole("checkbox")).toBeChecked()
    expect(
      screen.getByRole("button", { name: "Confirm and continue" })
    ).toBeEnabled()
    expect(mocks.preview).toHaveBeenCalledOnce()
    expect(mocks.confirm).not.toHaveBeenCalled()
    await choosePlan("Plus")
    expect(screen.queryByText(/Quoted amount due/)).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
  })
  it.each(["supported", "ineligible"])(
    "defers saved Flex restoration until the authoritative catalog arrives (%s)",
    async (mode) => {
      let finish!: (value: ReturnType<typeof plansFixture>) => void
      mocks.plans.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          legacy: false,
          status: mode === "ineligible" ? "active" : "none",
          planKey: "free",
        })
      )
      sessionStorage.setItem(
        "ditto.billingSelection:me:personal",
        JSON.stringify({
          savedAt: Date.now(),
          planKey: "solo",
          seats: "1",
          flex: true,
        })
      )
      renderCard()
      await waitFor(() => expect(mocks.plans).toHaveBeenCalledOnce())
      finish(plansFixture())
      if (mode === "supported") {
        expect(
          await screen.findByRole("heading", { name: `Review ${FLEX_REVIEW}` })
        ).toBeTruthy()
        expect(
          await screen.findByRole("button", { name: "Preview starter pack" })
        ).toBeTruthy()
      } else {
        expect(
          await screen.findByRole("button", { name: "Preview plan change" })
        ).toBeTruthy()
        expect(
          screen.queryByRole("heading", { name: `Review ${FLEX_REVIEW}` })
        ).toBeNull()
      }
      expect(mocks.checkout).not.toHaveBeenCalled()
      expect(mocks.paygCheckout).not.toHaveBeenCalled()
      expect(screen.queryByRole("checkbox")).toBeNull()
    }
  )
  it.each(["none", "incomplete_expired"])(
    "restores review-only Flex intent when subscription pricing is unavailable (%s)",
    async (status) => {
      mocks.plans.mockResolvedValue(plansFixture())
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          available: false,
          legacy: false,
          status,
          planKey: "free",
        })
      )
      sessionStorage.setItem(
        "ditto.billingSelection:me:personal",
        JSON.stringify({
          savedAt: Date.now(),
          planKey: "solo",
          seats: "1",
          flex: true,
        })
      )
      renderCard()
      expect(
        await screen.findByRole("heading", { name: `Review ${FLEX_REVIEW}` })
      ).toBeVisible()
      const preview = screen.getByRole("button", {
        name: "Preview starter pack",
      })
      expect(preview).toBeDisabled()
      fireEvent.click(preview)
      flush()
      expect(mocks.paygPreview).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
    }
  )
  it("restores review intent after a settled subscription error without enabling payment", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockRejectedValue(new Error("subscription unavailable"))
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({
        savedAt: Date.now(),
        planKey: "pro",
        seats: "3",
        flex: false,
      })
    )
    renderCard()
    expect(
      await screen.findByRole("heading", { name: "Review Pro" })
    ).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Subscription changes stay disabled"
    )
    expect(
      screen.getByRole("button", { name: "Confirm and continue" })
    ).toBeDisabled()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })
  it("restores a paid customer's selected upgrade without replacing it with their current plan", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "active",
        planKey: "solo",
        paidSeats: 1,
      })
    )
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({
        savedAt: Date.now(),
        planKey: "pro",
        seats: "7",
        flex: false,
      })
    )
    const view = renderCard()
    expect(await screen.findByLabelText("Total licensed seats")).toHaveValue(7)
    expect(screen.getByRole("heading", { name: "Review Pro" })).toBeTruthy()
    expect(screen.queryByLabelText("New plan")).toBeNull()
    expect(
      screen.getByRole("radiogroup", { name: "Choose a Ditto plan" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(
      sessionStorage.getItem("ditto.billingSelection:me:personal")
    ).toBeNull()
    view.unmount()
    renderCard()
    await screen.findByRole("heading", { name: "Choose a plan" })
    expect(screen.queryByRole("heading", { name: "Review Pro" })).toBeNull()
  })
  it("previews a restored selection at renewal even if it saved immediate timing", async () => {
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({
        savedAt: Date.now(),
        planKey: "solo",
        seats: "1",
        effective: "immediate",
      })
    )
    renderCard()
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenCalledWith(
        {
          planKey: "solo",
          paidSeats: 1,
          interval: "month",
          effective: "renewal",
        },
        undefined
      )
    )
  })
  it.each(["0", "NaN", "9007199254740992", "", "-1"])(
    "ignores an invalid saved seat count %s",
    async (seats) => {
      mocks.plans.mockResolvedValue(plansFixture())
      sessionStorage.setItem(
        "ditto.billingSelection:me:personal",
        JSON.stringify({
          savedAt: Date.now(),
          planKey: "pro",
          seats,
          flex: false,
        })
      )
      renderCard()
      expect(
        await screen.findByRole("heading", { name: "Choose a plan" })
      ).toBeTruthy()
      expect(screen.queryByRole("heading", { name: "Review Pro" })).toBeNull()
    }
  )
  it("clamps a valid restored seat count to the catalog minimum", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({
        savedAt: Date.now(),
        planKey: "pro",
        seats: "2",
        flex: false,
      })
    )
    renderCard()
    expect(await screen.findByLabelText("Total licensed seats")).toHaveValue(4)
  })
  it("does not invent 4 included seats on Pro when the catalogue omits includedSeats", async () => {
    const plans = plansFixture()
    delete plans.plans.find((plan) => plan.planKey === "pro")!.includedSeats
    mocks.plans.mockResolvedValue(plans)
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const pro = within(choices).getByRole("radio", { name: /Pro/ })
    expect(pro).not.toHaveTextContent(/4 seats included/)
    expect(pro).toHaveTextContent("Custom domains, manual models")
  })
  it("does not invent a deposit price when the catalogue omits it", async () => {
    const plans = plansFixture()
    delete plans.plans.find((plan) => plan.purchaseType === "deposit")!
      .depositAmountCents
    mocks.plans.mockResolvedValue(plans)
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const flex = within(choices).getByRole("radio", {
      name: FREE_TIER,
    })
    expect(flex).toHaveTextContent("Start free · add credits anytime")
    expect(flex).not.toHaveTextContent(/top-up|deposit/)
    expect(flex).not.toHaveTextContent(/\$5/)
  })
  it.each([
    [2_300_000_000, 11_500_000_000, "5× the weekly usage of Plus"],
    [2_500_000_000, 15_000_000_000, "6× the weekly usage of Plus"],
    [2_300_000_000, 12_000_000_000, "Shared weekly usage"],
  ])(
    "compares weekly usage from the catalog (%s and %s): %s",
    async (plusWeekly, proWeekly, shown) => {
      const plans = plansFixture()
      for (const plan of plans.plans) {
        if (plan.planKey === "solo") plan.weeklyCreditUnits = plusWeekly
        if (plan.planKey === "pro") plan.weeklyCreditUnits = proWeekly
      }
      mocks.plans.mockResolvedValue(plans)
      renderCard()
      const choices = await screen.findByRole("radiogroup", {
        name: "Choose a Ditto plan",
      })
      expect(
        within(choices).getByRole("radio", { name: /Pro/ })
      ).toHaveTextContent(shown)
    }
  )
  it.each(["deposit", "old-version", "different-window"])(
    "avoids a misleading comparison with a %s baseline",
    async (variant) => {
      const plans = plansFixture()
      const plus = plans.plans.find((plan) => plan.planKey === "solo")!
      if (variant === "deposit") plus.purchaseType = "deposit"
      if (variant === "old-version") plus.planVersion = "legacy"
      if (variant === "different-window") plus.weeklyCreditUnits = 10000000000
      mocks.plans.mockResolvedValue(plans)
      renderCard()
      const choices = await screen.findByRole("radiogroup", {
        name: "Choose a Ditto plan",
      })
      expect(
        within(choices).getByRole("radio", { name: /Pro/ })
      ).not.toHaveTextContent("6×")
    }
  )
  it("does not convert non-credit inference quantities into credits", async () => {
    const plans = plansFixture()
    const allowance = plans.plans
      .find((plan) => plan.planKey === "solo")!
      .resources.find((resource) => resource.resource === "inference")!
    allowance.quantityUnit = "standard_unit"
    allowance.included = 10_000_000_000
    mocks.plans.mockResolvedValue(plans)
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const plus = within(choices).getByRole("radio", { name: /Plus/ })
    expect(plus).toHaveTextContent("Monthly usage included")
    expect(plus).not.toHaveTextContent("10B credits / month")
    expect(
      within(choices).getByRole("radio", { name: /Pro/ })
    ).toHaveTextContent("Shared monthly usage")
  })
  it.each([
    ["plus", "Plus"],
    ["pro", "Pro"],
  ])("opens %s pricing review without starting payment", async (slug, name) => {
    const previous = window.location.href
    try {
      // The destination route is available before history finishes updating.
      window.history.replaceState({}, "", "/onboarding")
      mocks.location.mockReturnValueOnce({
        ...window.location,
        pathname: "/settings/usage",
        search: `?plan=${slug}`,
      })
      mocks.plans.mockResolvedValue({
        ...plansFixture(),
        hostedSubscriptions: true,
      })
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
      )
      mocks.resources.mockResolvedValue(
        resourcesFixture({
          planKey: "free",
          purchaseType: "free",
          status: "active",
        })
      )
      renderCard()
      await screen.findByRole("heading", { name: `Review ${name}` })
      expect(screen.getByRole("radio", { name })).toHaveAttribute(
        "aria-checked",
        "true"
      )
      expect(mocks.hostedCheckout).not.toHaveBeenCalled()
    } finally {
      window.history.replaceState({}, "", previous)
    }
  })
  it.each(["legacy", "new"])(
    "opens hosted %s Pro confirmation on the first press without setup or an app quote",
    async (kind) => {
      mocks.plans.mockResolvedValue({
        ...plansFixture(),
        hostedSubscriptions: true,
      })
      if (kind === "new")
        mocks.subscription.mockResolvedValue(
          subscriptionFixture({
            legacy: false,
            status: "none",
            planKey: "free",
          })
        )
      let reject!: (reason: Error) => void
      mocks.hostedCheckout.mockImplementation(
        () =>
          new Promise((_, fail) => {
            reject = fail
          })
      )
      renderCard()
      await choosePlan("Pro")
      const button = await screen.findByRole("button", {
        name: "Continue to Stripe",
      })
      await waitFor(() => expect(button).toBeEnabled())
      expect(
        screen.queryByRole("checkbox", { name: /I have reviewed the price/ })
      ).toBeNull()
      fireEvent.click(button)
      flush()
      await waitFor(() =>
        expect(mocks.hostedCheckout).toHaveBeenCalledExactlyOnceWith(
          "pro",
          4,
          undefined,
          "month"
        )
      )
      expect(
        screen.getByRole("button", { name: "Opening Stripe…" })
      ).toBeDisabled()
      fireEvent.click(button)
      flush()
      expect(mocks.hostedCheckout).toHaveBeenCalledOnce()
      expect(mocks.preview).not.toHaveBeenCalled()
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
      expect(mocks.fundingSetup).not.toHaveBeenCalled()
      expect(
        JSON.parse(
          sessionStorage.getItem("ditto.billingSelection:me:personal")!
        )
      ).toMatchObject({ planKey: "pro", seats: "4", flex: false })
      reject(new Error("Try the handoff again"))
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Continue to Stripe" })
        ).toBeEnabled()
      )
    }
  )
  it.each(["seat", "downgrade"])(
    "sends a current Pro %s change straight to hosted Stripe confirmation",
    async (kind) => {
      mocks.plans.mockResolvedValue({
        ...plansFixture(),
        hostedSubscriptions: true,
      })
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          legacy: false,
          planKey: "pro",
          paidSeats: 4,
          status: "active",
          price: {
            available: true,
            amountCents: 9700,
            currency: "usd",
            interval: "month",
          },
        })
      )
      let reject!: (reason: Error) => void
      mocks.hostedCheckout.mockImplementation(
        () =>
          new Promise((_, fail) => {
            reject = fail
          })
      )
      renderCard()
      await choosePlan(kind === "seat" ? "Pro" : "Plus")
      if (kind === "seat")
        fireEvent.input(screen.getByLabelText("Total licensed seats"), {
          target: { value: "5" },
        })
      flush()
      const button = await screen.findByRole("button", {
        name: "Continue to Stripe",
      })
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      flush()
      await waitFor(() =>
        expect(mocks.hostedCheckout).toHaveBeenCalledExactlyOnceWith(
          kind === "seat" ? "pro" : "solo",
          kind === "seat" ? 5 : 1,
          undefined,
          "month"
        )
      )
      expect(mocks.preview).not.toHaveBeenCalled()
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.fundingSetup).not.toHaveBeenCalled()
      reject(new Error("Stop before provider navigation"))
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Continue to Stripe" })
        ).toBeEnabled()
      )
    }
  )

  it("keeps a hosted subscription error out of the save-card loop", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.hostedCheckout.mockRejectedValue({
      payload: { code: "billing_details_required" },
      status: 400,
    })
    renderCard()
    await choosePlan("Pro")
    const button = await screen.findByRole("button", {
      name: "Continue to Stripe",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.hostedCheckout).toHaveBeenCalledOnce())
    await waitFor(() => expect(button).toBeEnabled())
    expect(mocks.fundingSetup).not.toHaveBeenCalled()
    expect(
      screen.queryByRole("button", { name: "Prepare billing details" })
    ).toBeNull()
  })
  it("keeps an in-flight hosted error out of setup when the capability changes", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    let reject!: (reason: unknown) => void
    mocks.hostedCheckout.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail
        })
    )
    const { client } = renderCard()
    await choosePlan("Pro")
    const button = await screen.findByRole("button", {
      name: "Continue to Stripe",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.hostedCheckout).toHaveBeenCalledOnce())
    client.setQueryData(["resourceBillingPlans", "me"], {
      ...plansFixture(),
      hostedSubscriptions: false,
    })
    await screen.findByRole("button", { name: "Preview plan change" })
    reject({ payload: { code: "billing_details_required" }, status: 400 })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Preview plan change" })
      ).toBeEnabled()
    )
    expect(mocks.fundingSetup).not.toHaveBeenCalled()
  })
  it("hides a legacy quote when a catalog refresh enables hosted checkout", async () => {
    mocks.preview.mockResolvedValue({ ...quote, planKey: "pro", paidSeats: 4 })
    const { client } = renderCard()
    await choosePlan("Pro")
    const button = await screen.findByRole("button", {
      name: "Preview plan change",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await screen.findByText(/Quoted amount due:/)
    client.setQueryData(["resourceBillingPlans", "me"], {
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    await screen.findByRole("button", { name: "Continue to Stripe" })
    await waitFor(() =>
      expect(screen.queryByText(/Quoted amount due:/)).toBeNull()
    )
    expect(
      screen.queryByRole("checkbox", { name: /I have reviewed the price/ })
    ).toBeNull()
  })
  it("keeps a hosted policy retry out of the legacy card preview", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.hostedCheckout.mockRejectedValue({
      payload: { code: "funding_policy_unavailable" },
      status: 503,
    })
    renderCard()
    await choosePlan("Pro")
    const button = await screen.findByRole("button", {
      name: "Continue to Stripe",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    const retry = await screen.findByRole("button", { name: "Try again" })
    await waitFor(() => expect(retry).toBeEnabled())
    fireEvent.click(retry)
    flush()
    await waitFor(() => expect(button).toBeEnabled())
    expect(mocks.preview).not.toHaveBeenCalled()
    expect(mocks.fundingSetup).not.toHaveBeenCalled()
  })
  it("still refuses a hosted handoff while a payment is held", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        wallet: { ...resourcesFixture().wallet, paymentHold: true },
      })
    )
    renderCard()
    await choosePlan("Pro")
    expect(
      await screen.findByRole("button", { name: "Continue to Stripe" })
    ).toBeDisabled()
    expect(mocks.hostedCheckout).not.toHaveBeenCalled()
  })
  it("never sends a fresh PAYG buyer into separate card setup even after an old-server error", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.paygPreview.mockRejectedValue({
      payload: { code: "billing_details_required" },
      status: 400,
    })
    renderCard()
    await choosePlan("Flex")
    const button = await screen.findByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledOnce())
    await waitFor(() => expect(button).toBeEnabled())
    expect(mocks.fundingSetup).not.toHaveBeenCalled()
    expect(
      screen.queryByText(/First, save your billing address and card/)
    ).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps the selected Pro plan while directing first subscription checkout to billing setup", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.checkout.mockRejectedValue({
      payload: { code: "billing_details_required" },
      status: 400,
    })
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    fireEvent.click(within(choices).getByRole("radio", { name: /Pro/ }))
    flush()
    fireEvent.click(
      screen.getByRole("checkbox", { name: /I have reviewed the price/ })
    )
    flush()
    const button = screen.getByRole("button", { name: "Confirm and continue" })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.fundingSetup).toHaveBeenCalledOnce())
    expect(mocks.checkout).toHaveBeenCalledWith("pro", 4, undefined, "month")
    expect(
      JSON.parse(sessionStorage.getItem("ditto.billingSelection:me:personal")!)
    ).toMatchObject({ planKey: "pro", seats: "4" })
    expect(
      screen.getByText(
        /Stripe needs your billing address and card before checkout/
      )
    ).toBeTruthy()
    expect(
      screen
        .getAllByRole("button", { name: "Add billing details and continue" })
        .every((button) => !(button as HTMLButtonElement).disabled)
    ).toBe(true)
    await choosePlan("Pro")
    expect(
      sessionStorage.getItem("ditto.billingSelection:me:personal")
    ).not.toBeNull()
    await choosePlan("Plus")
    expect(
      sessionStorage.getItem("ditto.billingSelection:me:personal")
    ).toBeNull()
  })
  it("reviews the Pro base and shared allowance when adding seats without creating another usage charge", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    await choosePlan("Pro")
    const summary = await screen.findByRole("region", {
      name: "Pro pricing summary",
    })
    expect(within(summary).getByText(/\$97.00/)).toBeTruthy()
    expect(
      within(summary).getByText(/6× the monthly usage of Plus/)
    ).toBeTruthy()
    fireEvent.input(screen.getByLabelText("Total licensed seats"), {
      target: { value: "6" },
    })
    flush()
    expect(within(summary).getByText(/\$147.00/)).toBeTruthy()
    expect(
      within(summary).getByText(/6× the monthly usage of Plus/)
    ).toBeTruthy()
    expect(summary).not.toHaveTextContent(/GB/)
    expect(within(summary).getByText(/uses your credit balance/)).toBeTruthy()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })

  it("uses the current subscription and seats when a restored plan has left the catalog", async () => {
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({ planKey: "solo", seats: "1", savedAt: Date.now() })
    )
    const plans = plansFixture()
    plans.plans = plans.plans.filter((plan) => plan.planKey !== "solo")
    mocks.plans.mockResolvedValue(plans)
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "active",
        planKey: "pro",
        paidSeats: 6,
      })
    )
    renderCard()
    await waitFor(() =>
      expect(screen.getByLabelText("Total licensed seats")).toHaveValue(6)
    )
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toBeTruthy()
  })
  it.each([false, true])(
    "offers a consented Flex deposit with simulator handoff=%s",
    async (simulator) => {
      vi.stubEnv("VITE_SIMULATOR", simulator ? "true" : "")
      if (simulator)
        mocks.paygCheckout.mockResolvedValue({
          url: "https://checkout.stripe.com/test",
        })
      mocks.plans.mockResolvedValue(plansFixture())
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          legacy: false,
          status: "none",
          planKey: "free",
          price: { amountCents: 0, currency: "usd", interval: "month" },
        })
      )
      mocks.resources.mockResolvedValue(
        resourcesFixture({
          planKey: "free",
          planName: "Ditto Free",
          billingModel: "flexible_credits",
          purchaseType: "free",
        })
      )
      renderCard()
      await choosePlan("Flex")
      const previewButton = await screen.findByRole("button", {
        name: "Preview starter pack",
      })
      expect(
        screen.queryByRole("button", { name: "Continue to Checkout" })
      ).toBeNull()
      expect(screen.getByText(/No recurring subscription/)).toBeTruthy()
      expect(
        screen.getByRole("region", { name: "Flex pricing summary" })
      ).toHaveTextContent("$5.00 starter pack")
      expect(screen.queryByText(/GB of included storage/)).toBeNull()
      expect(screen.queryByRole("table")).toBeNull()
      expect(
        screen.getAllByRole("link", { name: /Compare all plans/ })
      ).toHaveLength(1)
      expect(
        screen.getByRole("link", { name: /Compare all plans/ })
      ).toHaveAttribute("href", "https://heyditto.ai/pricing")
      expect(screen.queryByLabelText("New plan")).toBeNull()
      expect(screen.queryByText("Indexed memories")).toBeNull()
      await waitFor(() => expect(mocks.payg).toHaveBeenCalled())
      await waitFor(() => expect(previewButton).toBeEnabled())
      fireEvent.click(previewButton)
      flush()
      const button = await screen.findByRole("button", {
        name: "Continue to Checkout",
      })
      expect(button).toBeDisabled()
      const deposit = screen.getByText(/Starter pack:/)
      expect(deposit).toHaveTextContent("Starter pack: $5.00.")
      expect(deposit).toHaveTextContent("You get 5B credits.")
      expect(deposit).not.toHaveTextContent(/fee held back|top-up/)
      fireEvent.input(screen.getByLabelText("Monthly refill cap (USD)"), {
        target: { value: "100" },
      })
      fireEvent.click(
        screen.getByLabelText(
          /I authorize the \$5 starter pack and let Ditto save my card/
        )
      )
      flush()
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      flush()
      await waitFor(() =>
        expect(mocks.paygCheckout).toHaveBeenCalledExactlyOnceWith(
          "payg-bound-quote",
          {
            consent: true,
            amountCents: 2500,
            thresholdCents: 200,
            monthlyBudgetCents: 10000,
          }
        )
      )
      expect(mocks.checkout).not.toHaveBeenCalled()
      expect(mocks.preview).not.toHaveBeenCalled()
      expect(mocks.confirm).not.toHaveBeenCalled()
      if (simulator)
        await waitFor(() => expect(mocks.handoff).toHaveBeenCalledOnce())
      else expect(mocks.handoff).not.toHaveBeenCalled()
    }
  )
  it("states the quoted deposit and the sent refill terms in the consent", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.paygPreview.mockResolvedValue({
      quoteId: "payg-seven-dollar-quote",
      currency: "usd",
      depositAmountCents: 700,
      grossCents: 700,
      feeReserveCents: 0,
      creditUnits: 7000000000,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    })
    renderCard()
    await choosePlan("Flex")
    const preview = screen.getByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    flush()
    await screen.findByText(/You get 7B credits/)
    expect(
      screen.getByText(/Trigger: refills automatically/)
    ).toHaveTextContent(
      "Trigger: refills automatically when your balance drops below 2B credits."
    )
    expect(screen.getByText(/Refill size:/)).toHaveTextContent(
      "Refill size: 25B credits ($25 plus tax)."
    )
    expect(screen.getByText(/Monthly cap:/)).toHaveTextContent(
      "Monthly cap: includes fees and tax and resets on the 1st of each month (UTC)."
    )
    const consent = screen.getByRole("checkbox", {
      name: "I authorize the $7 starter pack and let Ditto save my card for $25 auto-refills (plus tax) when my balance drops below 2B credits, up to my monthly refill cap including fees and tax.",
    })
    // Invalid cap surfaces an explicit inline error rather than silently disabling.
    const capInput = screen.getByLabelText("Monthly refill cap (USD)")
    fireEvent.input(capInput, { target: { value: "10" } })
    flush()
    expect(capInput).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Monthly refill cap must be at least/
    )
    fireEvent.input(capInput, { target: { value: "100" } })
    flush()
    expect(capInput).toHaveAttribute("aria-invalid", "false")
    fireEvent.click(consent)
    flush()
    const checkout = screen.getByRole("button", {
      name: "Continue to Checkout",
    })
    await waitFor(() => expect(checkout).toBeEnabled())
    fireEvent.click(checkout)
    flush()
    await waitFor(() =>
      expect(mocks.paygCheckout).toHaveBeenCalledExactlyOnceWith(
        "payg-seven-dollar-quote",
        {
          consent: true,
          amountCents: 2500,
          thresholdCents: 200,
          monthlyBudgetCents: 10000,
        }
      )
    )
  })
  it("shows and sends $5 refills with their fee when the quote offers them", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.paygPreview.mockResolvedValue({
      quoteId: "payg-fee-quote",
      currency: "usd",
      depositAmountCents: 500,
      grossCents: 500,
      feeReserveCents: 0,
      creditUnits: 5000000000,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      minimumAutoTopupBudgetCents: 3250,
      minimumAutoTopupAmountCents: 500,
      autoTopupProcessingFeeCents: 98,
      minimumAutoTopupBudgetWithFeeCents: 778,
    })
    renderCard()
    await choosePlan("Flex")
    const preview = screen.getByRole("button", { name: "Preview starter pack" })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    flush()
    await screen.findByText(/You get 5B credits/)
    expect(screen.getByText(/Refill size:/).closest("li")).toHaveTextContent(
      "Refill size: 5B credits ($5.98 plus tax). Each charge includes a $0.98 processing fee, which adds no credits."
    )
    const capInput = screen.getByLabelText("Monthly refill cap (USD)")
    fireEvent.input(capInput, { target: { value: "7.77" } })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent("at least $7.78")
    fireEvent.input(capInput, { target: { value: "50" } })
    flush()
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /save my card for \$5\.98 auto-refills \(plus tax\)/,
      })
    )
    flush()
    const checkout = screen.getByRole("button", {
      name: "Continue to Checkout",
    })
    await waitFor(() => expect(checkout).toBeEnabled())
    fireEvent.click(checkout)
    flush()
    await waitFor(() =>
      expect(mocks.paygCheckout).toHaveBeenCalledExactlyOnceWith(
        "payg-fee-quote",
        {
          consent: true,
          amountCents: 500,
          thresholdCents: 200,
          monthlyBudgetCents: 5000,
          acceptProcessingFee: true,
        }
      )
    )
  })
  it("dismisses the plan review panel with Close and restores keyboard focusability", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    await choosePlan("Pro")
    expect(screen.getByRole("heading", { name: "Review Pro" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    flush()
    expect(screen.queryByRole("heading", { name: "Review Pro" })).toBeNull()
    const radios = within(
      screen.getByRole("radiogroup", { name: "Choose a Ditto plan" })
    ).getAllByRole("radio")
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1])
  })
  it("clears a Flex quote and consent when leaving review and choosing another plan", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    await choosePlan("Flex")
    const preview = screen.getByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    await screen.findByText(/You get 5B credits/)
    fireEvent.input(screen.getByLabelText("Monthly refill cap (USD)"), {
      target: { value: "100" },
    })
    fireEvent.click(
      screen.getByLabelText(
        /I authorize the \$5 starter pack and let Ditto save my card/
      )
    )
    flush()
    await choosePlan("Plus")
    expect(screen.queryByText(/Payment fee held back:/)).toBeNull()
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    await choosePlan("Flex")
    expect(
      screen.queryByRole("button", { name: "Continue to Checkout" })
    ).toBeNull()
    expect(screen.queryByText(/Payment fee held back:/)).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("does not sell Flex over an existing recurring subscription or fabricate activation while unavailable", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.payg.mockResolvedValue({
      purchaseType: "deposit",
      depositAmountCents: 500,
      activated: false,
      creditUnits: 0,
      available: false,
    })
    renderCard()
    await choosePlan("Flex")
    await waitFor(() => expect(mocks.payg).toHaveBeenCalled())
    expect(
      screen.queryByRole("button", { name: "Continue to Checkout" })
    ).toBeNull()
    expect(
      screen.queryByText(/Pay as you go is active on your account/)
    ).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps unavailable Flex Checkout disabled even when a Free user authorizes the deposit", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.payg.mockResolvedValue({
      purchaseType: "deposit",
      depositAmountCents: 500,
      activated: false,
      creditUnits: 0,
      available: false,
    })
    renderCard()
    await choosePlan("Flex")
    expect(
      await screen.findByText("Pay-as-you-go payments are being prepared.")
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Preview starter pack" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Continue to Checkout" })
    ).toBeNull()
    expect(
      screen.queryByText(/Pay as you go is active on your account/)
    ).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps settled Flex separate from recurring subscriptions and disables repeat activation", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        planKey: "payg",
        planName: "Flex",
        purchaseType: "deposit",
        billingModel: "flexible_credits",
      })
    )
    mocks.payg.mockResolvedValue({
      purchaseType: "deposit",
      depositAmountCents: 500,
      activated: true,
      creditUnits: 1230000000,
      available: true,
    })
    renderCard()
    await choosePlan("Flex")
    expect(
      await screen.findByText(/Pay as you go is active on your account/)
    ).toBeTruthy()
    expect(screen.getByText(/No recurring subscription/)).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Continue to Checkout" })
    ).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("requires a fresh preview after a Flex quote expires instead of executing stale consent", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.paygPreview.mockResolvedValue({
      quoteId: "expired-payg-quote",
      currency: "usd",
      depositAmountCents: 500,
      grossCents: 500,
      feeReserveCents: 114,
      creditUnits: 3860000000,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    })
    renderCard()
    await choosePlan("Flex")
    const preview = await screen.findByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    flush()
    const quote = await screen.findByText(/You get 3.86B credits/)
    expect(quote).toHaveTextContent("Payment fee held back: $1.14.")
    fireEvent.input(screen.getByLabelText("Monthly refill cap (USD)"), {
      target: { value: "100" },
    })
    fireEvent.click(
      screen.getByLabelText(
        /I authorize the \$5 starter pack and let Ditto save my card/
      )
    )
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to Checkout" })
    )
    flush()
    expect(
      await screen.findByText(/The starter pack preview expired/)
    ).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Continue to Checkout" })
    ).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("allows entering multi-digit licensed seats without clamping each keystroke", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    renderCard()
    await choosePlan("Pro")
    const seats = await screen.findByLabelText("Total licensed seats")
    fireEvent.input(seats, { target: { value: "1" } })
    flush()
    expect(seats).toHaveValue(1)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter at least 4 licensed seats."
    )
    fireEvent.input(seats, { target: { value: "" } })
    flush()
    expect(seats).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter at least 4 licensed seats."
    )
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
    fireEvent.input(seats, { target: { value: "12" } })
    flush()
    expect(seats).toHaveValue(12)
    expect(screen.queryByText("Enter at least 4 licensed seats.")).toBeNull()
    expect(seats).toHaveAttribute("aria-invalid", "false")
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    flush()
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenCalledWith(
        expect.objectContaining({ paidSeats: 12 }),
        undefined
      )
    )
  })
  it("explains a canceled retained period without opening either financial path", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "canceled",
        periodEnd: "2099-01-01T00:00:00Z",
      })
    )
    renderCard()
    await choosePlan("Plus")
    expect(
      await screen.findByText(/Your paid period ends on/)
    ).toHaveTextContent("you can still buy credits")
    const button = screen.getByRole("button", { name: "Preview plan change" })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    flush()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("allows an authoritative first Flex deposit during a retained canceled period", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "canceled",
        periodEnd: "2099-01-01T00:00:00Z",
      })
    )
    renderCard()
    await choosePlan("Flex")
    const preview = await screen.findByRole("button", {
      name: "Preview starter pack",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    flush()
    await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledOnce())
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
    const checkout = await screen.findByRole("button", {
      name: "Continue to Checkout",
    })
    expect(checkout).toBeDisabled()
    fireEvent.input(screen.getByLabelText("Monthly refill cap (USD)"), {
      target: { value: "100" },
    })
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I authorize the \$5 starter pack and let Ditto save my card/,
      })
    )
    flush()
    await waitFor(() => expect(checkout).toBeEnabled())
    fireEvent.click(checkout)
    flush()
    await waitFor(() =>
      expect(mocks.paygCheckout).toHaveBeenCalledExactlyOnceWith(
        "payg-bound-quote",
        {
          consent: true,
          amountCents: 2500,
          thresholdCents: 200,
          monthlyBudgetCents: 10000,
        }
      )
    )
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("starts a new Checkout after an incomplete first checkout expired", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "incomplete_expired" })
    )
    mocks.checkout.mockResolvedValue({
      url: "https://checkout.stripe.com/test",
    })
    renderCard()
    await choosePlan("Plus")
    expect(
      screen.queryByRole("button", { name: "Preview plan change" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith("solo", 1, undefined, "month")
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
  })
  it("uses a non-seat plan's catalog minimum as its quantity", async () => {
    const plans = plansFixture()
    plans.plans.find((plan) => plan.planKey === "solo")!.minimumSeats = 2
    mocks.plans.mockResolvedValue(plans)
    renderCard()
    await choosePlan("Plus")
    expect(screen.queryByLabelText("Total licensed seats")).toBeNull()
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenCalledWith(
        expect.objectContaining({ planKey: "solo", paidSeats: 2 }),
        undefined
      )
    )
  })
  it("allows new Checkout after a canceled paid period has expired", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "canceled",
        periodEnd: "2000-01-01T00:00:00Z",
      })
    )
    mocks.checkout.mockResolvedValue({
      url: "https://checkout.stripe.com/test",
    })
    renderCard()
    await choosePlan("Plus")
    fireEvent.click(await screen.findByRole("checkbox"))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    flush()
    await waitFor(() => expect(mocks.checkout).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("warns about used capacities missing from the selected plan", async () => {
    const plans = plansFixture()
    for (const plan of plans.plans) plan.capacities = []
    mocks.plans.mockResolvedValue(plans)
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        capacities: [
          {
            resource: "teleport_capsule",
            used: 2,
            reserved: 1,
            limit: 10,
          },
        ],
      })
    )
    renderCard()
    await choosePlan("Plus")
    expect(
      await screen.findByText(/Some current resources exceed/)
    ).toHaveTextContent("Teleport capsules")
  })
  it("uses the demo handoff for a first subscription instead of navigating", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "free", planKey: "free" })
    )
    mocks.checkout.mockResolvedValue({
      url: "https://checkout.stripe.com/test",
    })
    renderCard()
    await choosePlan("Plus")
    fireEvent.click(await screen.findByRole("checkbox"))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    flush()
    await waitFor(() => expect(mocks.handoff).toHaveBeenCalledOnce())
    expect(mocks.checkout).toHaveBeenCalledOnce()
    expect(window.location.pathname).not.toContain("checkout.stripe.com")
  })
  it("quotes Pro with four total seats and one shared allowance, without selling annual billing", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    renderCard()
    await choosePlan("Pro")
    const seatCount = await screen.findByLabelText("Total licensed seats")
    expect((seatCount as HTMLInputElement).value).toBe("4")
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toHaveTextContent("$97.00 / month")
    expect(screen.queryByText("Standard memory saves")).toBeNull()
    expect(screen.queryByLabelText("Billing interval")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    flush()
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenCalledWith(
        {
          planKey: "pro",
          paidSeats: 4,
          interval: "month",
          effective: "renewal",
        },
        undefined
      )
    )
  })
  it.each([
    [
      "billing_details_required",
      /Save your billing address and supported payment method/,
    ],
    ["funding_policy_unavailable", /Subscription purchases are paused/],
    ["unsupported_payment_rail", /Subscription purchases are paused/],
  ])(
    "shows the recovery path for plan-preview error %s",
    async (code, message) => {
      mocks.plans.mockResolvedValue(plansFixture())
      mocks.preview.mockRejectedValue({ code })
      renderCard()
      await choosePlan("Pro")
      fireEvent.click(
        screen.getByRole("button", { name: "Preview plan change" })
      )
      flush()
      expect(await screen.findByText(message as RegExp)).toBeTruthy()
    }
  )
  it("recovers an active subscription error through Flex after cancellation retains its period", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.subscription.mockResolvedValue(subscriptionFixture({ legacy: false }))
    mocks.preview.mockRejectedValue({ code: "billing_details_required" })
    renderCard()
    await choosePlan("Pro")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    const retry = await screen.findByRole("button", { name: "Try again" })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "canceled",
        periodEnd: new Date(Date.now() + 3600000).toISOString(),
      })
    )
    fireEvent.click(retry)
    flush()
    await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledOnce())
    expect(mocks.preview).toHaveBeenCalledOnce()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    )
  })
  it.each([
    "billing_details_required",
    "funding_policy_unavailable",
    "unsupported_payment_rail",
  ])(
    "recovers %s only after a successful noncharging preflight",
    async (code) => {
      mocks.preview
        .mockRejectedValueOnce({ code })
        .mockRejectedValueOnce({ code })
        .mockResolvedValue(quote)
      renderCard()
      await choosePlan("Plus")
      fireEvent.click(
        await screen.findByRole("button", { name: "Preview plan change" })
      )
      flush()
      const retry = await screen.findByRole("button", { name: "Try again" })
      const previewButton = screen.getByRole("button", {
        name: "Preview plan change",
      })
      // Missing billing details must keep the existing noncharging setup path usable.
      // Funding-policy failures remain latched until a fresh server preflight succeeds.
      if (code === "billing_details_required")
        expect(previewButton).toBeEnabled()
      else expect(previewButton).toBeDisabled()
      fireEvent.click(retry)
      flush()
      await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(retry).toBeEnabled())
      if (code === "billing_details_required")
        expect(previewButton).toBeEnabled()
      else expect(previewButton).toBeDisabled()
      fireEvent.click(retry)
      flush()
      const confirm = await screen.findByRole("button", {
        name: "Confirm and continue",
      })
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      )
      expect(confirm).toBeDisabled()
      fireEvent.click(screen.getByRole("checkbox"))
      flush()
      expect(confirm).toBeEnabled()
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
    }
  )
  it("clears a payment reconciliation latch only when a fresh same-payer wallet has no hold", async () => {
    mocks.preview.mockRejectedValueOnce({ code: "subscription_payment_hold" })
    renderCard()
    await choosePlan("Plus")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    const retry = await screen.findByRole("button", { name: "Try again" })
    const wallet = resourcesFixture()
    mocks.resources.mockResolvedValueOnce(
      resourcesFixture({ wallet: { ...wallet.wallet, paymentHold: true } })
    )
    fireEvent.click(retry)
    flush()
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(retry).toBeEnabled())
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
    fireEvent.click(retry)
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Preview plan change" })
      ).toBeEnabled()
    )
    expect(mocks.preview).toHaveBeenCalledOnce()
  })
  it("keeps the funding owner's implicit license fixed while a co-owner can receive a purchased license", async () => {
    mocks.plans.mockResolvedValue(plansFixture())
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        billingModel: "flexible_credits",
        planKey: "pro",
        ownerFunded: true,
        fundingOwnerUID: "me",
      })
    )
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "active",
        planKey: "pro",
        billingModel: "flexible_credits",
        fundingOwnerUID: "me",
        includedSeats: 4,
        paidSeats: 4,
        assignedSeats: 1,
        assignedMemberUIDs: ["me"],
      })
    )
    mocks.members = [
      { userUid: "me", name: "Funding owner", status: "active" },
      { userUid: "co-owner", name: "Co-owner", status: "active" },
    ]
    renderCard("org-1")
    const owner = await screen.findByRole("checkbox", {
      name: "Funding owner",
    })
    expect(owner).toBeChecked()
    expect(owner).toBeDisabled()
    const coOwner = screen.getByRole("checkbox", { name: "Co-owner" })
    expect(coOwner).not.toBeDisabled()
    fireEvent.click(coOwner)
    flush()
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith("org-1", "co-owner", true)
    )
  })
  it("shows the actual legacy price and preserves it without an automatic migration", async () => {
    renderCard()
    const current = await screen.findByText(/Current legacy subscription/)
    expect(current.closest("p")).toHaveTextContent("$5.00")
    expect(
      screen.getByText(/price, flexible grants, purchased balance/)
    ).toBeTruthy()
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(screen.queryByRole("table")).toBeNull()
    expect(
      screen.getByRole("link", { name: /Compare all plans/ })
    ).toHaveAttribute("href", "https://heyditto.ai/pricing")
    expect(screen.queryByText(/Stripe test mode/)).toBeNull()
  })
  it("labels subscriptions as test mode only when the server confirms the test path", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ testOnlyEconomics: true })
    )
    renderCard()
    expect(await screen.findByText(/Stripe test mode/)).toBeTruthy()
    expect(
      screen.getByText(/Some resource usage remains unavailable/)
    ).toBeTruthy()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("defaults to renewal and binds confirmation to a real quote and explicit consent", async () => {
    renderCard()
    await choosePlan("Plus")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    await screen.findByText(/Quoted amount due/)
    expect(mocks.preview).toHaveBeenCalledWith(
      {
        planKey: "solo",
        paidSeats: 1,
        interval: "month",
        effective: "renewal",
      },
      undefined
    )
    expect(screen.getByText(/\$21.50/)).toBeTruthy()
    const confirm = screen.getByRole("button", {
      name: "Confirm and continue",
    }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(confirm)
    flush()
    await waitFor(() =>
      expect(mocks.confirm).toHaveBeenCalledWith(
        {
          planKey: "solo",
          paidSeats: 1,
          interval: "month",
          effective: "renewal",
        },
        "bound-quote",
        undefined
      )
    )
  })
  it("requires fresh quote and consent after an unhandled confirmation failure", async () => {
    mocks.confirm.mockRejectedValue(new Error("Quote already consumed"))
    renderCard()
    await choosePlan("Plus")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    await screen.findByText(/Quoted amount due/)
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    flush()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(
      await screen.findByRole("button", { name: "Preview plan change" })
    ).toBeEnabled()
    expect(
      screen.queryByRole("button", { name: "Confirm and continue" })
    ).toBeNull()
  })
  it("requires a fresh quote after changing the target", async () => {
    renderCard()
    await choosePlan("Plus")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    flush()
    await screen.findByText(/Quoted amount due/)
    await choosePlan("Pro")
    expect(screen.queryByText(/Quoted amount due/)).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    flush()
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenLastCalledWith(
        {
          planKey: "pro",
          paidSeats: 4,
          interval: "month",
          effective: "renewal",
        },
        undefined
      )
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("always previews and confirms paid plan changes at renewal without a timing control", async () => {
    mocks.preview.mockResolvedValue({ ...quote, planKey: "pro", paidSeats: 4 })
    renderCard()
    await choosePlan("Pro")
    const previewButton = await screen.findByRole("button", {
      name: "Preview plan change",
    })
    const form = previewButton.closest("form")!
    expect(within(form).queryByText("When to change")).toBeNull()
    expect(within(form).queryByText(/Immediately/)).toBeNull()
    expect(within(form).queryByRole("combobox")).toBeNull()
    fireEvent.click(previewButton)
    flush()
    await screen.findByText(/Quoted amount due/)
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    flush()
    const renewal = {
      planKey: "pro",
      paidSeats: 4,
      interval: "month",
      effective: "renewal",
    }
    await waitFor(() =>
      expect(mocks.confirm).toHaveBeenCalledWith(
        renewal,
        "bound-quote",
        undefined
      )
    )
    expect(mocks.preview.mock.calls).toEqual([[renewal, undefined]])
  })
  it("blocks plan purchases while a refunded payment needs reconciliation", async () => {
    const current = resourcesFixture()
    mocks.resources.mockResolvedValue(
      resourcesFixture({ wallet: { ...current.wallet, paymentHold: true } })
    )
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "pro",
        status: "payment_hold",
      })
    )
    renderCard()
    await choosePlan("Plus")
    await screen.findByText(
      /A refunded or disputed payment needs reconciliation/
    )
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("keeps the pricing link visible while the rollout is off, without enabling payment actions", async () => {
    mocks.plans.mockResolvedValue({ ...plansFixture(), enabled: false })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ available: false })
    )
    renderCard()
    await choosePlan("Plus")
    await screen.findByRole("link", { name: /Compare all plans/ })
    expect(screen.getByText(/new plans are being prepared/)).toBeTruthy()
    expect(
      (
        screen.getByRole("button", {
          name: "Preview plan change",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true)
  })
  it("assigns only a purchased company license and excludes pending invitations", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "me" })
    )
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "pro",
        paidSeats: 1,
        assignedSeats: 0,
      })
    )
    mocks.members = [
      { userUid: "member-1", name: "Active member", status: "active" },
      { userUid: "invite-1", name: "Pending invite", status: "invited" },
    ]
    mocks.assign.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "pro",
        assignedSeats: 1,
        assignedMemberUIDs: ["member-1"],
      })
    )
    renderCard("company-1")
    const member = await screen.findByRole("checkbox", {
      name: "Active member",
    })
    expect(
      screen.queryByRole("checkbox", { name: "Pending invite" })
    ).toBeNull()
    fireEvent.click(member)
    flush()
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith("company-1", "member-1", true)
    )
  })
  it("keeps the member license intent visible when billing details must be added first", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "me" })
    )
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "pro",
        paidSeats: 1,
        assignedSeats: 0,
      })
    )
    mocks.members = [
      { userUid: "member-1", name: "Active member", status: "active" },
    ]
    mocks.assign.mockRejectedValueOnce({ code: "billing_details_required" })
    renderCard("company-1")
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Active member" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith("company-1", "member-1", true)
    )
    expect(mocks.fundingSetup).not.toHaveBeenCalled()
    expect(
      screen.getByRole("checkbox", { name: "Active member" })
    ).not.toBeChecked()
    expect(
      await screen.findByRole("button", { name: "Prepare billing details" })
    ).toBeEnabled()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })
  it("prevents assigning licenses beyond the purchased seat count", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "me" })
    )
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "pro",
        paidSeats: 1,
        assignedSeats: 1,
        assignedMemberUIDs: ["member-1"],
      })
    )
    mocks.members = [
      { userUid: "member-1", name: "Licensed member", status: "active" },
      { userUid: "member-2", name: "Other member", status: "active" },
    ]
    renderCard("company-1")
    expect(
      (
        (await screen.findByRole("checkbox", {
          name: "Other member",
        })) as HTMLInputElement
      ).disabled
    ).toBe(true)
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Licensed member",
        }) as HTMLInputElement
      ).disabled
    ).toBe(false)
  })
  it("keeps company subscription and licenses read-only for ordinary members", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "owner-1" })
    )
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, planKey: "pro" })
    )
    mocks.members = [
      { userUid: "owner-1", name: "Org Owner", status: "active" },
      { userUid: "member-1", name: "Active member", status: "active" },
    ]
    renderCard("company-1", false)
    await screen.findByRole("link", { name: /Compare all plans/ })
    expect(
      await screen.findByText(/This org is funded by the Pro plan of/)
    ).toHaveTextContent(
      "This org is funded by the Pro plan of Org Owner. Only they can upgrade the plan or add seats."
    )
    expect(
      screen.queryByRole("button", { name: "Preview plan change" })
    ).toBeNull()
    expect(mocks.subscription).not.toHaveBeenCalled()
    expect(screen.queryByRole("checkbox", { name: "Active member" })).toBeNull()
  })
  it("tells members of an unfunded org that the owner can start Pro", async () => {
    mocks.resources.mockResolvedValue(resourcesFixture({ ownerFunded: false }))
    renderCard("company-1", false)
    expect(
      await screen.findByText(/This org is not funded yet/)
    ).toHaveTextContent("The org owner can start Pro")
    expect(
      screen.queryByRole("button", { name: "Preview plan change" })
    ).toBeNull()
  })
  it("keeps native billing on its existing channel", () => {
    mocks.native = true
    renderCard()
    expect(mocks.subscription).not.toHaveBeenCalled()
    expect(screen.queryByRole("table")).toBeNull()
  })
  it.each(["none", "canceled"])(
    "recovers a Flex funding failure only through deposit preflight (%s)",
    async (status) => {
      mocks.plans.mockResolvedValue(plansFixture())
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          legacy: false,
          status,
          planKey: status === "none" ? "free" : "solo",
          periodEnd: "2099-01-01T00:00:00Z",
        })
      )
      const deposit = {
        quoteId: "retry-deposit",
        currency: "usd",
        depositAmountCents: 500,
        grossCents: 500,
        feeReserveCents: 114,
        creditUnits: 3860000000,
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      }
      mocks.paygPreview
        .mockRejectedValueOnce({ code: "funding_policy_unavailable" })
        .mockResolvedValue(deposit)
      renderCard()
      await choosePlan("Flex")
      const depositButton = await screen.findByRole("button", {
        name: "Preview starter pack",
      })
      await waitFor(() => expect(depositButton).toBeEnabled())
      fireEvent.click(depositButton)
      flush()
      const retry = await screen.findByRole("button", { name: "Try again" })
      fireEvent.click(retry)
      flush()
      await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledTimes(2))
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      )
      expect(mocks.checkoutPreview).not.toHaveBeenCalled()
      expect(mocks.preview).not.toHaveBeenCalled()
      expect(mocks.paygCheckout).not.toHaveBeenCalled()
    }
  )
  it.each([
    { matches: true, payer: "me" },
    { matches: false, payer: "me" },
    { matches: true, payer: "other" },
  ])(
    "requires the selected new subscription preflight (matching=$matching)",
    async ({ matches, payer }) => {
      const recovered = matches && payer === "me"
      mocks.plans.mockResolvedValue(plansFixture())
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
      )
      mocks.checkout.mockRejectedValue({ code: "funding_policy_unavailable" })
      const version = plansFixture().plans.find(
        (plan) => plan.planKey === "solo"
      )!.planVersion
      mocks.checkoutPreview.mockResolvedValue({
        ready: true,
        payerScope: "personal",
        payerId: payer,
        planVersion: version,
        planKey: matches ? "solo" : "pro",
        interval: "month",
        paidSeats: 1,
        amountCents: 1900,
        currency: "usd",
      })
      renderCard()
      await choosePlan("Plus")
      const checkbox = await screen.findByRole("checkbox")
      fireEvent.click(checkbox)
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm and continue" })
      )
      flush()
      const retry = await screen.findByRole("button", { name: "Try again" })
      fireEvent.click(retry)
      flush()
      await waitFor(() =>
        expect(mocks.checkoutPreview).toHaveBeenCalledWith(
          "solo",
          1,
          undefined,
          "month",
          version
        )
      )
      if (recovered)
        await waitFor(() =>
          expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
        )
      else await waitFor(() => expect(retry).toBeEnabled())
      expect(mocks.paygPreview).not.toHaveBeenCalled()
      expect(mocks.checkout).toHaveBeenCalledOnce()
      expect(
        screen.getByRole("button", { name: "Confirm and continue" })
      ).toBeDisabled()
      if (recovered)
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      else expect(retry).toBeInTheDocument()
    }
  )

  it("shows native Apple-managed v5 subscriptions without Stripe purchase actions", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        billingModel: "flexible_credits",
        includedSeats: 1,
        legacy: false,
        nativeStore: "apple",
        paidSeats: 1,
        planKey: "solo",
        planVersion: "2026_10_actual_usage_v5",
        price: { amountCents: 0, available: false, currency: "", interval: "" },
        status: "native",
      })
    )
    renderCard()
    await screen.findByText(/Managed through Apple/)
    expect(
      screen.getByText(
        /You chose to manage billing through Apple\. Open Ditto on iOS or Apple Subscriptions to make changes to this plan\./
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/Price unavailable/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Continue to Stripe" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Preview plan change" })
    ).toBeNull()
  })

  it("allows Apple-managed Pro org owners to assign member seats while hiding Stripe purchase controls", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        fundingOwnerUID: "me",
        ownerFunded: true,
        planKey: "pro",
        planName: "Pro",
      })
    )
    mocks.members = [
      { name: "Owner", status: "active", userUid: "me" },
      { name: "Teammate", status: "active", userUid: "teammate-1" },
    ]
    mocks.assign.mockResolvedValue({})
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        assignedMemberUIDs: ["me"],
        assignedSeats: 1,
        billingModel: "flexible_credits",
        fundingOwnerUID: "me",
        includedSeats: 4,
        legacy: false,
        nativeStore: "apple",
        paidSeats: 4,
        planKey: "pro",
        planVersion: "2026_10_actual_usage_v5",
        price: { amountCents: 0, available: false, currency: "", interval: "" },
        status: "native",
      })
    )
    renderCard("co-1")
    await screen.findByText(/Managed through Apple/)
    expect(
      screen.queryByRole("button", { name: "Continue to Stripe" })
    ).toBeNull()
    const teammateCheckbox = await screen.findByLabelText("Teammate")
    expect(teammateCheckbox).toBeEnabled()
    fireEvent.click(teammateCheckbox)
    flush()
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith("co-1", "teammate-1", true)
    )
  })

  it("shows Managed through Google Play for native Google Play v5 subscriptions without Stripe purchase actions", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        billingModel: "flexible_credits",
        includedSeats: 1,
        legacy: false,
        nativeStore: "google_play",
        paidSeats: 1,
        planKey: "solo",
        planVersion: "2026_10_actual_usage_v5",
        price: { amountCents: 0, available: false, currency: "", interval: "" },
        status: "native",
      })
    )
    renderCard()
    await screen.findByText(/Managed through Google Play/)
    expect(
      screen.getByText(
        /You chose to manage billing through Google Play\. Open Ditto on Android or Google Play Subscriptions to make changes to this plan\./
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/Managed through Apple/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Continue to Stripe" })
    ).toBeNull()
  })

  it("shows neutral mobile app store copy when nativeStore is omitted", async () => {
    mocks.plans.mockResolvedValue({
      ...plansFixture(),
      hostedSubscriptions: true,
    })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        billingModel: "flexible_credits",
        includedSeats: 1,
        legacy: false,
        paidSeats: 1,
        planKey: "solo",
        planVersion: "2026_10_actual_usage_v5",
        price: { amountCents: 0, available: false, currency: "", interval: "" },
        status: "native",
      })
    )
    renderCard()
    await screen.findByText(/Managed through mobile app store/)
    expect(
      screen.getByText(
        /You chose to manage billing through your mobile app store\./
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/Managed through Apple/)).toBeNull()
    expect(screen.queryByText(/Managed through Google Play/)).toBeNull()
  })
})
