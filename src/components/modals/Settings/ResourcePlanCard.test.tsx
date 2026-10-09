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
  flexiblePlansFixture,
  paygPlansFixture,
  plansFixture,
  resourcesFixture,
  subscriptionFixture,
} from "./resourceBilling.test.fixtures"

const mocks = vi.hoisted(() => ({
  plans: vi.fn(),
  handoff: vi.fn(),
  resources: vi.fn(),
  subscription: vi.fn(),
  preview: vi.fn(),
  confirm: vi.fn(),
  checkout: vi.fn(),
  checkoutPreview: vi.fn(),
  payg: vi.fn(),
  paygPreview: vi.fn(),
  paygCheckout: vi.fn(),
  fundingSetup: vi.fn(),
  assign: vi.fn(),
  spacePreview: vi.fn(),
  spaceConfirm: vi.fn(),
  native: false,
  members: [] as Array<{ userUid: string; name: string; status: string }>,
}))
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
  previewResourceCheckout: mocks.checkoutPreview,
  assignBusinessSeat: mocks.assign,
  previewSpaceAddon: mocks.spacePreview,
  confirmSpaceAddon: mocks.spaceConfirm,
}))
vi.mock("@/api/payg", () => ({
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
async function choosePlan(name: "Flex" | "Plus" | "Pro") {
  const choices = await screen.findByRole("radiogroup", {
    name: "Choose a Ditto plan",
  })
  fireEvent.click(
    within(choices).getByRole("radio", { name: new RegExp(name) })
  )
  await screen.findByRole("heading", { name: `Review ${name}` })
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
      feeReserveCents: 114,
      creditUnits: 3860000000,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    })
    mocks.assign.mockReset()
    mocks.spacePreview.mockReset().mockResolvedValue({
      quoteId: "space-bound-quote",
      quantity: 2,
      amountDueCents: 1000,
      monthlyAmountCents: 1000,
      currency: "usd",
      effectiveAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    })
    mocks.spaceConfirm.mockReset().mockResolvedValue({})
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
      await screen.findByText(/Current legacy subscription/)
      const preview = await screen.findByRole("button", {
        name: "Preview plan change",
      })
      expect(preview).toBeDisabled()
      fireEvent.click(preview)
      expect(mocks.preview).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
    }
  )
  it("blocks Flex preview until the wallet snapshot is available", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.resources.mockImplementation(() => new Promise(() => {}))
    renderCard()
    await choosePlan("Flex")
    const preview = await screen.findByRole("button", {
      name: "Preview Flex deposit",
    })
    await waitFor(() => expect(mocks.payg).toHaveBeenCalled())
    expect(preview).toBeDisabled()
    fireEvent.click(preview)
    expect(mocks.paygPreview).not.toHaveBeenCalled()
  })
  it("blocks confirmation if the wallet read fails after a quote was previewed", async () => {
    const { client } = renderCard()
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    const confirm = await screen.findByRole("button", {
      name: "Confirm and continue",
    })
    fireEvent.click(screen.getByRole("checkbox"))
    expect(confirm).toBeEnabled()
    mocks.resources.mockRejectedValue(new Error("wallet refresh unavailable"))
    await client.refetchQueries({
      queryKey: ["billingResources", "me", "personal"],
    })
    await waitFor(() => expect(confirm).toBeDisabled())
    fireEvent.click(confirm)
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it.each(["free", "solo", "pro"])(
    "shows the authoritative current %s plan without relying on a legacy profile status",
    async (key) => {
      const catalog = paygPlansFixture()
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
      const titles = await screen.findAllByText(plan.name, { selector: "span" })
      const title = titles.find((item) => item.closest("p"))!
      expect(title.closest("p")).toHaveTextContent(
        key === "free"
          ? "No recurring subscription"
          : `$${(plan.monthlyAmountCents / 100).toFixed(2)}`
      )
      expect(screen.queryByText("Current legacy subscription")).toBeNull()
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
    expect(await screen.findByText(/Price unavailable/)).toBeTruthy()
    expect(
      screen.getByText(/Current legacy subscription/)
    ).not.toHaveTextContent("$0.00")
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeEnabled()
  })
  it("selects the available Pro plan for an owner-funded org without Business", async () => {
    const catalog = flexiblePlansFixture()
    catalog.plans = catalog.plans.filter((plan) => plan.planKey !== "business")
    mocks.plans.mockResolvedValue(catalog)
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        billingModel: "flexible_credits",
        ownerFunded: true,
        fundingOwnerUID: "me",
      })
    )
    renderCard("org-1")
    await waitFor(() =>
      expect(screen.getByLabelText("New plan")).toHaveValue("pro")
    )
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
      fireEvent.click(
        await screen.findByRole("button", { name: "Preview plan change" })
      )
      const confirm = await screen.findByRole("button", {
        name: "Confirm and continue",
      })
      fireEvent.click(screen.getByRole("checkbox"))
      fireEvent.click(confirm)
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
    mocks.plans.mockResolvedValue(paygPlansFixture())
    renderCard()
    await choosePlan("Pro")
    expect(
      screen.getByRole("region", { name: "Pro pricing summary" })
    ).toBeTruthy()
    fireEvent.input(screen.getByLabelText("Total licensed seats"), {
      target: { value: "0" },
    })
    expect(
      screen.queryByRole("region", { name: "Pro pricing summary" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
  })
  it("offers Flex, Plus and Pro cards and selects Pro's four included seats", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    expect(within(choices).getAllByRole("radio")).toHaveLength(3)
    expect(within(choices).getByText("Flex")).toBeTruthy()
    expect(within(choices).getByText("Plus")).toBeTruthy()
    fireEvent.click(within(choices).getByRole("radio", { name: /Pro/ }))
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
    mocks.plans.mockResolvedValue(paygPlansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    fireEvent.click(within(choices).getByRole("radio", { name: /Flex/ }))
    expect(screen.queryByLabelText("New plan")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Confirm and continue" })
    ).not.toBeInTheDocument()
    const previewDeposit = screen.getByRole("button", {
      name: "Preview Flex deposit",
    })
    await waitFor(() => expect(previewDeposit).toBeEnabled())
    fireEvent.click(previewDeposit)
    await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledOnce())
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("keeps choices mounted and focus stable while switching Flex, Plus and Pro", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
    for (const name of ["Flex", "Pro", "Plus", "Flex"] as const) {
      const button = within(choices).getByRole("radio", {
        name: new RegExp(name),
      })
      button.focus()
      fireEvent.click(button)
      await screen.findByRole("heading", { name: `Review ${name}` })
      expect(screen.getAllByRole("status")).toContain(announcement)
      expect(announcement).toHaveTextContent(`Review ${name}`)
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
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
  it("does not convert per-seat non-credit inference quantities into shared dollars", async () => {
    const plans = flexiblePlansFixture()
    const business = plans.plans.find((plan) => plan.planKey === "business")!
    business.resources.find(
      (row) => row.resource === "inference"
    )!.quantityUnit = "standard_unit"
    mocks.plans.mockResolvedValue(plans)
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "me" })
    )
    renderCard("org-1")
    expect(
      await screen.findByText(/Each licensed seat costs/)
    ).toHaveTextContent("includes $0.00 of shared usage")
  })
  it("keeps Pro's drafted seats and bound quote when clicking its selected choice again", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    await screen.findByText(/Quoted amount due/)
    fireEvent.click(screen.getByRole("checkbox"))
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
  it.each(["supported", "unsupported", "ineligible"])(
    "defers saved Flex restoration until the authoritative catalog arrives (%s)",
    async (mode) => {
      let finish!: (value: ReturnType<typeof paygPlansFixture>) => void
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
      finish(mode === "unsupported" ? plansFixture() : paygPlansFixture())
      if (mode === "supported") {
        expect(
          await screen.findByRole("heading", { name: "Review Flex" })
        ).toBeTruthy()
        expect(
          await screen.findByRole("button", { name: "Preview Flex deposit" })
        ).toBeTruthy()
      } else {
        expect(
          await screen.findByRole("button", {
            name:
              mode === "ineligible"
                ? "Preview plan change"
                : "Confirm and continue",
          })
        ).toBeTruthy()
        expect(
          screen.queryByRole("heading", { name: "Review Flex" })
        ).toBeNull()
      }
      expect(mocks.checkout).not.toHaveBeenCalled()
      expect(mocks.paygCheckout).not.toHaveBeenCalled()
      if (mode === "unsupported")
        expect(screen.getByRole("checkbox")).not.toBeChecked()
      else expect(screen.queryByRole("checkbox")).toBeNull()
    }
  )
  it.each(["none", "incomplete_expired"])(
    "restores review-only Flex intent when subscription pricing is unavailable (%s)",
    async (status) => {
      mocks.plans.mockResolvedValue(paygPlansFixture())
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
        await screen.findByRole("heading", { name: "Review Flex" })
      ).toBeVisible()
      const preview = screen.getByRole("button", {
        name: "Preview Flex deposit",
      })
      expect(preview).toBeDisabled()
      fireEvent.click(preview)
      expect(mocks.paygPreview).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
    }
  )
  it("restores review intent after a settled subscription error without enabling payment", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
  it("retains annual billing through a first-subscription billing-details redirect", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    mocks.checkout.mockRejectedValue({ code: "billing_details_required" })
    const view = renderCard()
    fireEvent.change(await screen.findByLabelText("Billing interval"), {
      target: { value: "year" },
    })
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    await waitFor(() => expect(mocks.fundingSetup).toHaveBeenCalledOnce())
    expect(
      JSON.parse(sessionStorage.getItem("ditto.billingSelection:me:personal")!)
    ).toMatchObject({ interval: "year", effective: "renewal" })
    view.unmount()
    renderCard()
    expect(await screen.findByLabelText("Billing interval")).toHaveValue("year")
    expect(screen.queryByRole("checkbox")).not.toBeChecked()
  })
  it.each([
    ["year", "immediate", "year", "immediate"],
    ["invalid", "invalid", "month", "renewal"],
    [undefined, undefined, "month", "renewal"],
  ])(
    "restores validated billing terms %s/%s",
    async (interval, effective, expectedInterval, expectedEffective) => {
      sessionStorage.setItem(
        "ditto.billingSelection:me:personal",
        JSON.stringify({
          savedAt: Date.now(),
          planKey: "solo",
          seats: "1",
          interval,
          effective,
        })
      )
      renderCard()
      expect(await screen.findByLabelText("Billing interval")).toHaveValue(
        expectedInterval
      )
      expect(await screen.findByLabelText("When to change")).toHaveValue(
        expectedEffective
      )
    }
  )
  it.each(["0", "NaN", "9007199254740992", "", "-1"])(
    "ignores an invalid saved seat count %s",
    async (seats) => {
      mocks.plans.mockResolvedValue(paygPlansFixture())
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
  it("does not restore an unsupported personal Business selection as reviewed", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({
        savedAt: Date.now(),
        planKey: "business",
        seats: "4",
        flex: false,
      })
    )
    renderCard()
    expect(
      await screen.findByRole("heading", { name: "Choose a plan" })
    ).toBeTruthy()
    expect(screen.queryByRole("heading", { name: /Review/ })).toBeNull()
    await choosePlan("Plus")
    expect(screen.getByRole("heading", { name: "Review Plus" })).toBeTruthy()
    expect(screen.queryByRole("checkbox")).toBeNull()
  })
  it("clamps a valid restored seat count to the catalog minimum", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
  it("does not invent a deposit price when the catalogue omits it", async () => {
    const plans = paygPlansFixture()
    delete plans.plans.find((plan) => plan.purchaseType === "deposit")!
      .depositAmountCents
    mocks.plans.mockResolvedValue(plans)
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const flex = within(choices).getByRole("radio", { name: /Flex/ })
    expect(flex).toHaveTextContent("—")
    expect(flex).not.toHaveTextContent("$5.00")
  })
  it("does not convert non-credit inference quantities into dollars", async () => {
    const plans = paygPlansFixture()
    const allowance = plans.plans
      .find((plan) => plan.planKey === "solo")!
      .resources.find((resource) => resource.resource === "inference")!
    allowance.quantityUnit = "standard_unit"
    allowance.included = 1_000_000_000
    mocks.plans.mockResolvedValue(plans)
    renderCard()
    const choices = await screen.findByRole("radiogroup", {
      name: "Choose a Ditto plan",
    })
    const plus = within(choices).getByRole("radio", { name: /Plus/ })
    expect(plus).toHaveTextContent("$0.00 credits / month")
    expect(plus).not.toHaveTextContent("$1.00 credits / month")
  })
  it("moves a fresh Flex purchase into billing setup and keeps a visible retry", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
      name: "Preview Flex deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(mocks.fundingSetup).toHaveBeenCalledOnce())
    const retry = screen.getAllByRole("button", {
      name: "Add billing details and continue",
    })[0]
    expect(retry).toBeEnabled()
    expect(
      screen.getByText(/First, save your billing address and card/)
    ).toBeTruthy()
    expect(
      screen.getByText(/First, save your billing address and card/)
    ).not.toHaveTextContent("$5")
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps the selected Pro plan while directing first subscription checkout to billing setup", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
    fireEvent.click(
      screen.getByRole("checkbox", { name: /I have reviewed the price/ })
    )
    const button = screen.getByRole("button", { name: "Confirm and continue" })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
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
    mocks.plans.mockResolvedValue(paygPlansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    await choosePlan("Pro")
    const summary = await screen.findByRole("region", {
      name: "Pro pricing summary",
    })
    expect(within(summary).getByText(/\$97.00/)).toBeTruthy()
    expect(within(summary).getByText(/\$60.00 of credits/)).toBeTruthy()
    fireEvent.input(screen.getByLabelText("Total licensed seats"), {
      target: { value: "6" },
    })
    expect(within(summary).getByText(/\$147.00/)).toBeTruthy()
    expect(within(summary).getByText(/\$80.00 of credits/)).toBeTruthy()
    expect(summary).toHaveTextContent("1,000 GB")
    fireEvent.click(
      within(summary).getByRole("button", { name: "Storage pricing" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Storage pricing" })
    ).toHaveTextContent("$0.02 of credits per GB-month")
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Storage pricing" }), {
      key: "Escape",
    })
    expect(within(summary).getByText(/Additional usage varies/)).toBeTruthy()
    expect(mocks.checkout).not.toHaveBeenCalled()
  })

  it("uses the current subscription and seats when a restored plan has left the catalog", async () => {
    sessionStorage.setItem(
      "ditto.billingSelection:me:personal",
      JSON.stringify({ planKey: "solo", seats: "1", savedAt: Date.now() })
    )
    const plans = paygPlansFixture()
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
      mocks.plans.mockResolvedValue(paygPlansFixture())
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
        name: "Preview Flex deposit",
      })
      expect(
        screen.queryByRole("button", { name: "Continue to Flex Checkout" })
      ).toBeNull()
      expect(screen.getByText(/No recurring subscription/)).toBeTruthy()
      expect(
        screen.getByRole("region", { name: "Flex pricing summary" })
      ).toHaveTextContent("$5.00 one time")
      fireEvent.click(screen.getByRole("button", { name: "Storage pricing" }))
      expect(
        await screen.findByText(/GB of included storage/)
      ).toHaveTextContent(
        "1 GB of included storage. Additional storage requires funded credits"
      )
      fireEvent.keyDown(
        screen.getByRole("dialog", { name: "Storage pricing" }),
        { key: "Escape" }
      )
      expect(screen.queryByRole("table")).toBeNull()
      expect(
        screen.getByRole("link", { name: /Compare all plans/ })
      ).toHaveAttribute("href", "https://heyditto.ai/pricing")
      expect(screen.queryByLabelText("New plan")).toBeNull()
      expect(screen.queryByText("Indexed memories")).toBeNull()
      await waitFor(() => expect(mocks.payg).toHaveBeenCalled())
      await waitFor(() => expect(previewButton).toBeEnabled())
      fireEvent.click(previewButton)
      const button = await screen.findByRole("button", {
        name: "Continue to Flex Checkout",
      })
      expect(button).toBeDisabled()
      expect(screen.getByText(/Payment fee reserve:/)).toHaveTextContent(
        "Payment fee reserve: $1.14. Net usage credits: $3.86"
      )
      fireEvent.click(
        screen.getByLabelText(/I authorize the quoted one-time Flex payment/)
      )
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      await waitFor(() =>
        expect(mocks.paygCheckout).toHaveBeenCalledExactlyOnceWith(
          "payg-bound-quote"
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
  it("clears a Flex quote and consent when leaving review and choosing another plan", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
    )
    renderCard()
    await choosePlan("Flex")
    const preview = screen.getByRole("button", {
      name: "Preview Flex deposit",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    await screen.findByText(/Payment fee reserve:/)
    fireEvent.click(
      screen.getByLabelText(/I authorize the quoted one-time Flex payment/)
    )
    await choosePlan("Plus")
    expect(screen.queryByText(/Payment fee reserve:/)).toBeNull()
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    await choosePlan("Flex")
    expect(
      screen.queryByRole("button", { name: "Continue to Flex Checkout" })
    ).toBeNull()
    expect(screen.queryByText(/Payment fee reserve:/)).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("does not sell Flex over an existing recurring subscription or fabricate activation while unavailable", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
      screen.queryByRole("button", { name: "Continue to Flex Checkout" })
    ).toBeNull()
    expect(screen.queryByText(/Your Flex deposit is settled/)).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps unavailable Flex Checkout disabled even when a Free user authorizes the deposit", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
      await screen.findByText("Flex payments are being prepared.")
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Preview Flex deposit" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Continue to Flex Checkout" })
    ).toBeNull()
    expect(screen.queryByText(/Your Flex deposit is settled/)).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("keeps settled Flex separate from recurring subscriptions and disables repeat activation", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
    expect(await screen.findByText(/Your Flex deposit is settled/)).toBeTruthy()
    expect(screen.getByText(/No recurring subscription/)).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Continue to Flex Checkout" })
    ).toBeNull()
    expect(screen.queryByLabelText("When to change")).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("requires a fresh preview after a Flex quote expires instead of executing stale consent", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
      name: "Preview Flex deposit",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    expect(await screen.findByText(/Net usage credits: \$3.86/)).toBeTruthy()
    fireEvent.click(
      screen.getByLabelText(/I authorize the quoted one-time Flex payment/)
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to Flex Checkout" })
    )
    expect(await screen.findByText(/The Flex quote expired/)).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Continue to Flex Checkout" })
    ).toBeNull()
    expect(mocks.paygCheckout).not.toHaveBeenCalled()
  })
  it("allows entering multi-digit licensed seats without clamping each keystroke", async () => {
    mocks.plans.mockResolvedValue(flexiblePlansFixture())
    renderCard()
    fireEvent.change(await screen.findByLabelText("New plan"), {
      target: { value: "pro" },
    })
    const seats = await screen.findByLabelText("Total licensed seats")
    fireEvent.input(seats, { target: { value: "1" } })
    expect(seats).toHaveValue(1)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter at least 4 licensed seats."
    )
    fireEvent.input(seats, { target: { value: "" } })
    expect(seats).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter at least 4 licensed seats."
    )
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
    fireEvent.input(seats, { target: { value: "12" } })
    expect(seats).toHaveValue(12)
    expect(screen.queryByText("Enter at least 4 licensed seats.")).toBeNull()
    expect(seats).toHaveAttribute("aria-invalid", "false")
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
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
    expect(
      await screen.findByText(/Your paid period ends on/)
    ).toHaveTextContent("you can still buy credits")
    const button = screen.getByRole("button", { name: "Preview plan change" })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("allows an authoritative first Flex deposit during a retained canceled period", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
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
      name: "Preview Flex deposit",
    })
    await waitFor(() => expect(preview).toBeEnabled())
    fireEvent.click(preview)
    await waitFor(() => expect(mocks.paygPreview).toHaveBeenCalledOnce())
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
    const checkout = screen.getByRole("button", {
      name: "Continue to Flex Checkout",
    })
    expect(checkout).toBeDisabled()
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I authorize the quoted one-time Flex payment/,
      })
    )
    await waitFor(() => expect(checkout).toBeEnabled())
    fireEvent.click(checkout)
    await waitFor(() =>
      expect(mocks.paygCheckout).toHaveBeenCalledExactlyOnceWith(
        "payg-bound-quote"
      )
    )
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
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
    fireEvent.click(await screen.findByRole("checkbox"))
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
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
    expect(
      await screen.findByText(/Some current resources exceed/)
    ).toHaveTextContent("Teleport capsules")
  })
  it("uses the demo handoff for a first subscription instead of navigating", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    mocks.plans.mockResolvedValue(flexiblePlansFixture())
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "free", planKey: "free" })
    )
    mocks.checkout.mockResolvedValue({
      url: "https://checkout.stripe.com/test",
    })
    renderCard()
    fireEvent.click(await screen.findByRole("checkbox"))
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    await waitFor(() => expect(mocks.handoff).toHaveBeenCalledOnce())
    expect(mocks.checkout).toHaveBeenCalledOnce()
    expect(window.location.pathname).not.toContain("checkout.stripe.com")
  })
  it("quotes Pro with four total seats and one shared allowance, without selling annual billing", async () => {
    mocks.plans.mockResolvedValue(flexiblePlansFixture())
    renderCard()
    const selector = await screen.findByLabelText("New plan")
    fireEvent.change(selector, { target: { value: "pro" } })
    const seatCount = await screen.findByLabelText("Total licensed seats")
    expect((seatCount as HTMLInputElement).value).toBe("4")
    expect(
      screen.getByRole("region", { name: "Ditto Pro pricing summary" })
    ).toHaveTextContent("$97.00 / month")
    expect(screen.queryByText("Standard memory saves")).toBeNull()
    expect(screen.queryByLabelText("Billing interval")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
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
      mocks.plans.mockResolvedValue(flexiblePlansFixture())
      mocks.preview.mockRejectedValue({ code })
      renderCard()
      fireEvent.change(await screen.findByLabelText("New plan"), {
        target: { value: "pro" },
      })
      fireEvent.click(
        screen.getByRole("button", { name: "Preview plan change" })
      )
      expect(await screen.findByText(message as RegExp)).toBeTruthy()
    }
  )
  it("recovers an active subscription error through Flex after cancellation retains its period", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
    mocks.subscription.mockResolvedValue(subscriptionFixture({ legacy: false }))
    mocks.preview.mockRejectedValue({ code: "billing_details_required" })
    renderCard()
    await choosePlan("Pro")
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    const retry = await screen.findByRole("button", { name: "Try again" })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "canceled",
        periodEnd: new Date(Date.now() + 3600000).toISOString(),
      })
    )
    fireEvent.click(retry)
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
      fireEvent.click(
        await screen.findByRole("button", { name: "Preview plan change" })
      )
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
      await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(retry).toBeEnabled())
      if (code === "billing_details_required")
        expect(previewButton).toBeEnabled()
      else expect(previewButton).toBeDisabled()
      fireEvent.click(retry)
      const confirm = await screen.findByRole("button", {
        name: "Confirm and continue",
      })
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      )
      expect(confirm).toBeDisabled()
      fireEvent.click(screen.getByRole("checkbox"))
      expect(confirm).toBeEnabled()
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.checkout).not.toHaveBeenCalled()
    }
  )
  it("clears a payment reconciliation latch only when a fresh same-payer wallet has no hold", async () => {
    mocks.preview.mockRejectedValueOnce({ code: "subscription_payment_hold" })
    renderCard()
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    const retry = await screen.findByRole("button", { name: "Try again" })
    const wallet = resourcesFixture()
    mocks.resources.mockResolvedValueOnce(
      resourcesFixture({ wallet: { ...wallet.wallet, paymentHold: true } })
    )
    fireEvent.click(retry)
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(retry).toBeEnabled())
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
    fireEvent.click(retry)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Preview plan change" })
      ).toBeEnabled()
    )
    expect(mocks.preview).toHaveBeenCalledOnce()
  })
  it("warns about selected subscription storage capacity even when Flex is in the catalog", async () => {
    mocks.plans.mockResolvedValue(paygPlansFixture())
    const snapshot = resourcesFixture()
    mocks.resources.mockResolvedValue(
      resourcesFixture({
        capacities: snapshot.capacities.map((c) =>
          c.resource === "managed_object_bytes"
            ? { ...c, used: 2000000000000, reserved: 0 }
            : { ...c, used: 0, reserved: 0 }
        ),
      })
    )
    renderCard()
    await choosePlan("Pro")
    expect(
      await screen.findByText(/Some current resources exceed/)
    ).toHaveTextContent("Storage (GB)")
  })
  it("describes Business's per-seat price and shared usage instead of free extra licenses", async () => {
    mocks.plans.mockResolvedValue(flexiblePlansFixture())
    renderCard()
    fireEvent.change(await screen.findByLabelText("New plan"), {
      target: { value: "business" },
    })
    expect(
      await screen.findByText(/Each licensed seat costs/)
    ).toHaveTextContent("$25.00 per month and includes $10.00")
    expect(screen.queryByText(/Each additional seat costs/)).toBeNull()
    fireEvent.input(screen.getByLabelText("Total licensed seats"), {
      target: { value: "2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenCalledWith(
        expect.objectContaining({ planKey: "business", paidSeats: 2 }),
        undefined
      )
    )
  })
  it("keeps the funding owner's implicit license fixed while a co-owner can receive a purchased license", async () => {
    mocks.plans.mockResolvedValue(flexiblePlansFixture())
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
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith("org-1", "co-owner", true)
    )
  })
  it.each(["preview", "confirm"])(
    "offers payment-rail recovery for an extra-space %s",
    async (stage) => {
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({
          legacy: false,
          status: "active",
          planKey: "pro",
          extraSpaceSlots: 0,
        })
      )
      const error = { payload: { code: "unsupported_payment_rail" } }
      if (stage === "preview") mocks.spacePreview.mockRejectedValue(error)
      else mocks.spaceConfirm.mockRejectedValue(error)
      renderCard()
      fireEvent.input(await screen.findByLabelText("Total extra space slots"), {
        target: { value: "2" },
      })
      fireEvent.click(
        screen.getByRole("button", { name: "Preview extra spaces" })
      )
      if (stage === "confirm") {
        await screen.findByRole("button", { name: "Confirm extra spaces" })
        fireEvent.click(
          screen.getByLabelText(
            /I authorize this recurring space add-on change/
          )
        )
        fireEvent.click(
          screen.getByRole("button", { name: "Confirm extra spaces" })
        )
      }
      expect(
        await screen.findByText(/Subscription purchases are paused/)
      ).toBeTruthy()
    }
  )
  it("requires a payer-bound preview and separate consent before buying extra spaces", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        status: "active",
        planKey: "pro",
        extraSpaceSlots: 0,
      })
    )
    renderCard()
    const input = await screen.findByLabelText("Total extra space slots")
    fireEvent.input(input, { target: { value: "" } })
    expect(
      screen.getByRole("button", { name: "Preview extra spaces" })
    ).toBeDisabled()
    fireEvent.input(input, { target: { value: "2" } })
    fireEvent.click(
      screen.getByRole("button", { name: "Preview extra spaces" })
    )
    await waitFor(() =>
      expect(mocks.spacePreview).toHaveBeenCalledWith(2, undefined)
    )
    const confirm = await screen.findByRole("button", {
      name: "Confirm extra spaces",
    })
    expect(confirm.hasAttribute("disabled")).toBe(true)
    expect(mocks.spaceConfirm).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByLabelText(/I authorize this recurring space add-on change/)
    )
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(mocks.spaceConfirm).toHaveBeenCalledWith(
        2,
        "space-bound-quote",
        undefined
      )
    )
  })
  it("opens billing setup when an extra-space preview requires billing details", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "active", planKey: "pro" })
    )
    mocks.spacePreview.mockRejectedValue({
      payload: { code: "billing_details_required" },
      status: 400,
    })
    renderCard()
    fireEvent.input(await screen.findByLabelText("Total extra space slots"), {
      target: { value: "2" },
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Preview extra spaces" })
    )
    await waitFor(() => expect(mocks.fundingSetup).toHaveBeenCalledOnce())
    expect(mocks.spaceConfirm).not.toHaveBeenCalled()
  })
  it("restores the extra-space selection after funding setup without restoring a quote or consent", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, status: "active", planKey: "pro" })
    )
    mocks.spacePreview.mockRejectedValue({
      payload: { code: "billing_details_required" },
      status: 400,
    })
    const view = renderCard()
    fireEvent.input(await screen.findByLabelText("Total extra space slots"), {
      target: { value: "2" },
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Preview extra spaces" })
    )
    await waitFor(() => expect(mocks.fundingSetup).toHaveBeenCalledOnce())
    expect(
      JSON.parse(sessionStorage.getItem("ditto.billingSelection:me:personal")!)
        .spaceQuantity
    ).toBe("2")
    view.unmount()
    renderCard()
    expect(await screen.findByLabelText("Total extra space slots")).toHaveValue(
      2
    )
    expect(
      screen.queryByRole("button", { name: "Confirm extra spaces" })
    ).toBeNull()
    expect(
      screen.queryByLabelText(/I authorize this recurring space add-on change/)
    ).toBeNull()
    expect(mocks.spaceConfirm).not.toHaveBeenCalled()
    mocks.spacePreview.mockClear()
    fireEvent.click(
      screen.getByRole("button", { name: "Preview extra spaces" })
    )
    await waitFor(() =>
      expect(mocks.spacePreview).toHaveBeenCalledWith(2, undefined)
    )
  })
  it("does not sell new space add-ons to a grandfathered contract", async () => {
    renderCard()
    await screen.findByText(/Current legacy subscription/)
    expect(
      screen.queryByRole("button", { name: "Preview extra spaces" })
    ).toBeNull()
  })
  it("shows the actual legacy price and preserves it without an automatic migration", async () => {
    renderCard()
    await screen.findByText(/Current legacy subscription/)
    expect(screen.getByText(/\$5.00/)).toBeTruthy()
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
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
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
    fireEvent.click(confirm)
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
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    await screen.findByText(/Quoted amount due/)
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(
      await screen.findByRole("button", { name: "Preview plan change" })
    ).toBeEnabled()
    expect(
      screen.queryByRole("button", { name: "Confirm and continue" })
    ).toBeNull()
  })
  it("requires a fresh quote after changing the target or timing", async () => {
    renderCard()
    fireEvent.click(
      await screen.findByRole("button", { name: "Preview plan change" })
    )
    await screen.findByText(/Quoted amount due/)
    fireEvent.change(screen.getByLabelText("New plan"), {
      target: { value: "pro" },
    })
    expect(screen.queryByText(/Quoted amount due/)).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    fireEvent.change(screen.getByLabelText("When to change"), {
      target: { value: "immediate" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenLastCalledWith(
        {
          planKey: "pro",
          paidSeats: 1,
          interval: "month",
          effective: "immediate",
        },
        undefined
      )
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("confirms the server's renewal fallback after requesting an immediate change", async () => {
    renderCard()
    await screen.findByRole("button", { name: "Preview plan change" })
    fireEvent.change(screen.getByLabelText("When to change"), {
      target: { value: "immediate" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Preview plan change" }))
    await screen.findByText(/Quoted amount due/)
    expect(mocks.preview).toHaveBeenCalledWith(
      {
        planKey: "solo",
        paidSeats: 1,
        interval: "month",
        effective: "immediate",
      },
      undefined
    )
    expect(
      (screen.getByLabelText("When to change") as HTMLSelectElement).value
    ).toBe("renewal")
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm and continue" })
    )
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
  it("blocks plan and space purchases while a refunded payment needs reconciliation", async () => {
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
    await screen.findByText(
      /A refunded or disputed payment needs reconciliation/
    )
    expect(
      screen.getByRole("button", { name: "Preview plan change" })
    ).toBeDisabled()
    const spaces = screen.queryByRole("button", {
      name: "Preview extra spaces",
    })
    if (spaces) expect(spaces).toBeDisabled()
    expect(mocks.checkout).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.spaceConfirm).not.toHaveBeenCalled()
  })
  it("keeps the pricing link visible while the rollout is off, without enabling payment actions", async () => {
    mocks.plans.mockResolvedValue({ ...plansFixture(), enabled: false })
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ available: false })
    )
    renderCard()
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
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "business",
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
        planKey: "business",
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
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledWith("company-1", "member-1", true)
    )
  })
  it("keeps the member license intent visible when billing details must be added first", async () => {
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "business",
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
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({
        legacy: false,
        planKey: "business",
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
    mocks.subscription.mockResolvedValue(
      subscriptionFixture({ legacy: false, planKey: "business" })
    )
    mocks.members = [
      { userUid: "member-1", name: "Active member", status: "active" },
    ]
    renderCard("company-1", false)
    await screen.findByRole("link", { name: /Compare all plans/ })
    expect(
      screen.getByRole("link", { name: /Compare all plans/ })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Preview plan change" })
    ).toBeNull()
    expect(mocks.subscription).not.toHaveBeenCalled()
    expect(screen.queryByRole("checkbox", { name: "Active member" })).toBeNull()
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
      mocks.plans.mockResolvedValue(paygPlansFixture())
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
        name: "Preview Flex deposit",
      })
      await waitFor(() => expect(depositButton).toBeEnabled())
      fireEvent.click(depositButton)
      const retry = await screen.findByRole("button", { name: "Try again" })
      fireEvent.click(retry)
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
      mocks.plans.mockResolvedValue(paygPlansFixture())
      mocks.subscription.mockResolvedValue(
        subscriptionFixture({ legacy: false, status: "none", planKey: "free" })
      )
      mocks.checkout.mockRejectedValue({ code: "funding_policy_unavailable" })
      const version = paygPlansFixture().plans.find(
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
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm and continue" })
      )
      const retry = await screen.findByRole("button", { name: "Try again" })
      fireEvent.click(retry)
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
})
