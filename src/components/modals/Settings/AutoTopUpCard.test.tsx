import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AutoTopUp } from "@/api/autoTopUp"
import { DittoHTTPError } from "@/types/errors"
import AutoTopUpCard from "./AutoTopUpCard"

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  setup: vi.fn(),
  native: false,
}))
let authUser = () => ({ uid: "me" })
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => authUser() }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }))
vi.mock("@/lib/errors", async (original) => {
  const actual = await original<typeof import("@/lib/errors")>()
  return { ...actual, notifyError: vi.fn(actual.toUserFacingError) }
})
vi.mock("@/api/autoTopUp", async (original) => ({
  ...(await original<typeof import("@/api/autoTopUp")>()),
  getAutoTopUp: mocks.get,
  updateAutoTopUp: mocks.patch,
  setupAutoTopUp: mocks.setup,
}))

function configuration(overrides: Partial<AutoTopUp> = {}): AutoTopUp {
  return {
    enabled: false,
    amountCents: 2500,
    thresholdCents: 500,
    monthlyBudgetCents: 0,
    monthlySpentCents: 0,
    monthlyReservedCents: 0,
    pending: false,
    status: "disabled",
    paymentMethodReady: true,
    ...overrides,
  }
}
function renderCard(companyId?: string, gcTime = 0) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<div>Outer suspended</div>}>
        <div>Billing shell</div>
        <AutoTopUpCard companyId={companyId} />
      </Loading>
    </QueryClientProvider>
  ))
  return client
}
async function loaded() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Set up auto-top-up" })
  )
  flush()
  await screen.findByRole("button", { name: "Enable auto-top-up" })
}
const enableButton = () =>
  screen.getByRole("button", {
    name: "Enable auto-top-up",
  }) as HTMLButtonElement
const budgetInput = () =>
  screen.getByLabelText("Monthly refill cap (USD)") as HTMLInputElement

describe("automatic credit top-up controls", () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    sessionStorage.clear()
    authUser = () => ({ uid: "me" })
    mocks.native = false
    mocks.get.mockReset().mockResolvedValue(configuration())
    mocks.patch.mockReset().mockResolvedValue(
      configuration({
        enabled: true,
        status: "ready",
        monthlyBudgetCents: 5000,
      })
    )
    mocks.setup.mockReset()
  })
  it("discloses setup only on request and clears unsubmitted consent when closed", async () => {
    renderCard()
    const toggle = await screen.findByRole("button", {
      name: "Set up auto-top-up",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).not.toHaveAttribute("aria-controls")
    expect(screen.getByText("Auto-top-up is off.")).toBeTruthy()
    expect(screen.queryByLabelText("Monthly refill cap (USD)")).toBeNull()
    fireEvent.click(toggle)
    flush()
    expect(
      document.getElementById(toggle.getAttribute("aria-controls")!)
    ).toBeTruthy()
    expect(
      screen.getByText(/This limit caps what auto-top-up charges your card/)
    ).toHaveTextContent(
      "each calendar month (UTC), fees and tax included. A top-up runs only if its full charge fits in what is left."
    )
    fireEvent.input(budgetInput(), { target: { value: "50" } })
    flush()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Set up auto-top-up" }))
    flush()
    expect(budgetInput().value).toBe("50")
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(enableButton()).toBeDisabled()
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  it("prefills sensible defaults for unconfigured accounts while still requiring explicit consent", async () => {
    renderCard()
    await loaded()
    expect(
      (screen.getByLabelText("Balance threshold (USD)") as HTMLInputElement)
        .value
    ).toBe("5")
    expect(
      (screen.getByLabelText("Top-up amount (USD)") as HTMLInputElement).value
    ).toBe("25")
    expect(budgetInput().value).toBe("100")
    expect(enableButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    expect(enableButton().disabled).toBe(false)
    fireEvent.click(enableButton())
    flush()
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith(
        {
          enabled: true,
          amountCents: 2500,
          thresholdCents: 500,
          monthlyBudgetCents: 10000,
        },
        undefined
      )
    )
  })
  it("shows clear saved/active state after enabling, refreshes balance queries, and only shows Save changes when edited", async () => {
    mocks.patch
      .mockResolvedValueOnce(
        configuration({
          enabled: true,
          status: "ready",
          monthlyBudgetCents: 10000,
          monthlySpentCents: 2750,
        })
      )
      .mockResolvedValueOnce(
        configuration({
          enabled: true,
          status: "ready",
          monthlyBudgetCents: 15000,
          monthlySpentCents: 2750,
        })
      )
    const client = renderCard()
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    await loaded()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(enableButton())
    flush()
    await screen.findByRole("button", { name: "Disable auto-top-up" })
    // Confirms active/saved state + immediate charge, without a misleading Save button.
    expect(screen.queryByText("3. Save your changes")).toBeNull()
    expect(screen.getByText("3. Auto-top-up active")).toBeTruthy()
    expect(screen.getByTestId("auto-top-up-saved-status")).toHaveTextContent(
      "Auto-top-up is active and your limits are saved. Charged $27.50 to top up your balance."
    )
    expect(screen.queryByRole("button", { name: /Save/i })).toBeNull()
    // Refreshes related billing/balance queries without triggering a second autoTopUp fetch.
    expect(invalidateSpy).toHaveBeenCalledOnce()
    expect(mocks.get).toHaveBeenCalledOnce()

    // Editing a limit reveals Save changes; reverting hides it again.
    fireEvent.input(budgetInput(), { target: { value: "150" } })
    flush()
    const saveChanges = screen.getByRole("button", {
      name: "Save changes",
    }) as HTMLButtonElement
    expect(saveChanges).toBeEnabled()
    fireEvent.input(budgetInput(), { target: { value: "100" } })
    flush()
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()

    // Saving a new limit hides Save changes and shows confirmation feedback.
    fireEvent.input(budgetInput(), { target: { value: "150" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenLastCalledWith(
        {
          enabled: true,
          amountCents: 2500,
          thresholdCents: 500,
          monthlyBudgetCents: 15000,
        },
        undefined
      )
    )
    expect(
      await screen.findByTestId("auto-top-up-saved-status")
    ).toHaveTextContent("Changes saved.")
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()
  })
  it("adopts the successful update response without a second read that can fail", async () => {
    mocks.get
      .mockResolvedValueOnce(configuration())
      .mockRejectedValue(new Error("read unavailable"))
    const client = renderCard()
    await loaded()
    fireEvent.input(budgetInput(), { target: { value: "50" } })
    flush()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(enableButton())
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Disable auto-top-up" })
      ).toBeEnabled()
    )
    expect(mocks.get).toHaveBeenCalledOnce()
    expect(client.getQueryData(["autoTopUp", "me", "personal"])).toMatchObject({
      enabled: true,
      monthlyBudgetCents: 5000,
    })
    expect(
      screen.queryByText(/Auto-top-up settings are unavailable/)
    ).toBeNull()
  })
  it("stores a successful save for the original payer after an account switch", async () => {
    const [currentUser, setCurrentUser] = createSignal({ uid: "me" })
    authUser = currentUser
    let resolve!: (value: AutoTopUp) => void
    mocks.patch.mockReturnValue(
      new Promise<AutoTopUp>((done) => {
        resolve = done
      })
    )
    const client = renderCard(undefined, Infinity)
    await loaded()
    fireEvent.input(budgetInput(), { target: { value: "50" } })
    flush()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(enableButton())
    flush()
    await waitFor(() => expect(mocks.patch).toHaveBeenCalledOnce())
    setCurrentUser({ uid: "other-user" })
    flush()
    await loaded()
    await waitFor(() => expect(budgetInput().value).toBe("100"))
    const updated = configuration({
      enabled: true,
      status: "ready",
      monthlyBudgetCents: 5000,
    })
    resolve(updated)
    await waitFor(() =>
      expect(client.getQueryData(["autoTopUp", "me", "personal"])).toEqual(
        updated
      )
    )
    expect(
      client.getQueryData(["autoTopUp", "other-user", "personal"])
    ).toMatchObject({ enabled: false })
    expect(enableButton()).toBeDisabled()
    setCurrentUser({ uid: "me" })
    flush()
    await screen.findByRole("button", { name: "Disable auto-top-up" })
  })
  it("requires a reusable payment method and does not opt in while setting one up", async () => {
    mocks.get.mockResolvedValue(configuration({ paymentMethodReady: false }))
    mocks.setup.mockRejectedValue(new Error("Stripe setup unavailable"))
    renderCard()
    await loaded()
    fireEvent.input(budgetInput(), { target: { value: "50" } })
    flush()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    expect(enableButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Add payment method" }))
    flush()
    await screen.findByRole("alert")
    expect(screen.queryByText("Stripe setup unavailable")).toBeNull()
    expect(mocks.setup).toHaveBeenCalledWith(undefined)
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  it("rejects an insufficient budget and a threshold greater than the refill with inline errors", async () => {
    renderCard()
    await loaded()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.input(budgetInput(), { target: { value: "24.99" } })
    flush()
    expect(enableButton().disabled).toBe(true)
    expect(budgetInput()).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Monthly refill cap must be at least the refill amount/
    )
    fireEvent.input(budgetInput(), { target: { value: "50" } })
    flush()
    const threshold = screen.getByLabelText("Balance threshold (USD)")
    fireEvent.input(threshold, {
      target: { value: "26" },
    })
    flush()
    expect(enableButton().disabled).toBe(true)
    expect(threshold).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      /cannot exceed refill amount/
    )
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  describe("with a processing fee", () => {
    const amountInput = () =>
      screen.getByLabelText("Top-up amount (USD)") as HTMLInputElement
    const withFee = (overrides: Partial<AutoTopUp> = {}) =>
      configuration({
        minimumAmountCents: 500,
        processingFeeCents: 158,
        processingFeeAccepted: false,
        ...overrides,
      })
    it("starts new accounts at $5, shows the exact charge, and accepts the fee with it", async () => {
      mocks.get.mockResolvedValue(withFee())
      renderCard()
      await loaded()
      expect(amountInput().value).toBe("5")
      expect(budgetInput().value).toBe("100")
      expect(screen.getByTestId("auto-top-up-charge")).toHaveTextContent(
        "Each refill: $5.00 of credits, $5.98 charged each time, plus tax. The charge includes a $0.98 processing fee, which adds no credits."
      )
      expect(enableButton()).toBeDisabled()
      const consent = screen.getByRole("checkbox", {
        name: /charge my saved payment method \$5\.98 plus tax for each \$5\.00 refill/,
      })
      fireEvent.click(consent)
      flush()
      // A different charge needs its own authorization.
      fireEvent.input(amountInput(), { target: { value: "10" } })
      flush()
      expect(consent).not.toBeChecked()
      expect(enableButton()).toBeDisabled()
      fireEvent.input(amountInput(), { target: { value: "5" } })
      flush()
      fireEvent.click(consent)
      flush()
      fireEvent.click(enableButton())
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledWith(
          {
            enabled: true,
            amountCents: 500,
            thresholdCents: 500,
            monthlyBudgetCents: 10000,
            acceptProcessingFee: true,
          },
          undefined
        )
      )
    })
    it("requires whole dollars from $5 and a cap that covers the fee", async () => {
      mocks.get.mockResolvedValue(withFee())
      renderCard()
      await loaded()
      for (const value of ["4", "5.50", "1001"]) {
        fireEvent.input(amountInput(), { target: { value } })
        flush()
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Refill amount must be a whole dollar from $5 to $1,000."
        )
        expect(screen.queryByTestId("auto-top-up-charge")).toBeNull()
      }
      fireEvent.input(amountInput(), { target: { value: "5" } })
      fireEvent.input(budgetInput(), { target: { value: "5.97" } })
      flush()
      expect(screen.getByRole("alert")).toHaveTextContent(
        "must cover one refill with its processing fee ($5.98)"
      )
      fireEvent.input(budgetInput(), { target: { value: "5.98" } })
      flush()
      expect(screen.queryByRole("alert")).toBeNull()
    })
    it("keeps fee-free refills as they are until the amount changes, then asks again", async () => {
      const current = withFee({
        enabled: true,
        status: "ready",
        monthlyBudgetCents: 10000,
      })
      mocks.get.mockResolvedValue(current)
      mocks.patch.mockResolvedValueOnce({
        ...current,
        monthlyBudgetCents: 5000,
      })
      renderCard()
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit auto-top-up" })
      )
      flush()
      expect(amountInput().value).toBe("25")
      expect(screen.getByTestId("auto-top-up-charge")).toHaveTextContent(
        "$25.00 charged each time, plus tax. Your refills have no processing fee."
      )
      fireEvent.input(budgetInput(), { target: { value: "50" } })
      flush()
      expect(screen.queryByRole("checkbox")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledWith(
          {
            enabled: true,
            amountCents: 2500,
            thresholdCents: 500,
            monthlyBudgetCents: 5000,
          },
          undefined
        )
      )
      await screen.findByText("Changes saved.")
      fireEvent.input(amountInput(), { target: { value: "5" } })
      flush()
      const save = screen.getByRole("button", { name: "Save changes" })
      expect(save).toBeDisabled()
      fireEvent.click(screen.getByRole("checkbox", { name: /\$5\.98/ }))
      flush()
      expect(save).toBeEnabled()
      fireEvent.click(save)
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenLastCalledWith(
          expect.objectContaining({
            amountCents: 500,
            acceptProcessingFee: true,
          }),
          undefined
        )
      )
    })
    it("re-sends acceptance when editing refills that already include the fee", async () => {
      mocks.get.mockResolvedValue(
        withFee({
          enabled: true,
          status: "ready",
          amountCents: 500,
          processingFeeCents: 98,
          processingFeeAccepted: true,
          monthlyBudgetCents: 10000,
        })
      )
      renderCard()
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit auto-top-up" })
      )
      flush()
      expect(screen.getByTestId("auto-top-up-charge")).toHaveTextContent(
        "$5.98 charged each time"
      )
      fireEvent.input(budgetInput(), { target: { value: "50" } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledWith(
          expect.objectContaining({
            amountCents: 500,
            monthlyBudgetCents: 5000,
            acceptProcessingFee: true,
          }),
          undefined
        )
      )
    })
    it("asks again when an accepted refill changes to a different charge", async () => {
      mocks.get.mockResolvedValue(
        withFee({
          enabled: true,
          status: "ready",
          amountCents: 500,
          processingFeeCents: 98,
          processingFeeAccepted: true,
          monthlyBudgetCents: 10000,
        })
      )
      renderCard()
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit auto-top-up" })
      )
      flush()
      fireEvent.input(amountInput(), { target: { value: "50" } })
      flush()
      const save = screen.getByRole("button", { name: "Save changes" })
      expect(save).toBeDisabled()
      fireEvent.submit(save.closest("form")!)
      flush()
      expect(mocks.patch).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("checkbox", { name: /\$50\.00 refill/ }))
      flush()
      expect(save).toBeEnabled()
      fireEvent.click(save)
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledWith(
          expect.objectContaining({
            amountCents: 5000,
            acceptProcessingFee: true,
          }),
          undefined
        )
      )
    })
    it("lets the payer accept an unaccepted charge without editing a limit", async () => {
      mocks.get.mockResolvedValue(
        withFee({
          enabled: true,
          status: "ready",
          amountCents: 500,
          processingFeeCents: 98,
          monthlyBudgetCents: 10000,
        })
      )
      renderCard()
      fireEvent.click(
        await screen.findByRole("button", { name: "Edit auto-top-up" })
      )
      flush()
      const save = screen.getByRole("button", { name: "Save changes" })
      expect(save).toBeDisabled()
      fireEvent.click(screen.getByRole("checkbox", { name: /\$5\.98/ }))
      flush()
      fireEvent.click(save)
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledWith(
          expect.objectContaining({
            amountCents: 500,
            acceptProcessingFee: true,
          }),
          undefined
        )
      )
    })
    it("offers only $25 fee-free refills when the server does not report the fee", async () => {
      renderCard()
      await loaded()
      expect(amountInput().value).toBe("25")
      expect(screen.queryByTestId("auto-top-up-charge")).toBeNull()
      fireEvent.input(amountInput(), { target: { value: "5" } })
      flush()
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Refill amount must be a whole dollar from $25 to $1,000."
      )
    })
  })
  it("disables future charges even while a company payment is pending", async () => {
    mocks.get.mockResolvedValue(
      configuration({
        enabled: true,
        status: "pending",
        pending: true,
        monthlyReservedCents: 2500,
        monthlyBudgetCents: 5000,
      })
    )
    mocks.patch.mockResolvedValue(configuration())
    renderCard("org-1")
    const disable = await screen.findByRole("button", {
      name: "Disable auto-top-up",
    })
    expect(
      screen.getByText(/a payment already in progress may still complete/)
    ).toBeTruthy()
    fireEvent.click(disable)
    flush()
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith({ enabled: false }, "org-1")
    )
  })
  it.each(["requires_action", "failed", "budget_exhausted"] as const)(
    "shows an actionable %s status without initiating another charge",
    async (status) => {
      mocks.get.mockResolvedValue(
        configuration({ enabled: true, status, monthlyBudgetCents: 5000 })
      )
      renderCard()
      await screen.findByRole("button", { name: "Disable auto-top-up" })
      const message =
        status === "requires_action"
          ? /Your bank requires authentication/
          : status === "failed"
            ? /automatic payment failed/
            : /budget reached/
      expect(screen.getByText(message)).toBeTruthy()
      expect(mocks.patch).not.toHaveBeenCalled()
    }
  )
  it("adopts later server limits after every edited field is reverted", async () => {
    mocks.get.mockResolvedValue(configuration({ monthlyBudgetCents: 5000 }))
    const client = renderCard()
    await loaded()
    fireEvent.input(budgetInput(), { target: { value: "72" } })
    flush()
    fireEvent.input(budgetInput(), { target: { value: "50.00" } })
    flush()
    client.setQueryData(
      ["autoTopUp", "me", "personal"],
      configuration({
        amountCents: 3000,
        thresholdCents: 600,
        monthlyBudgetCents: 8000,
      })
    )
    await waitFor(() => expect(budgetInput()).toHaveValue("80"))
    expect(screen.getByLabelText("Top-up amount (USD)")).toHaveValue("30")
    expect(screen.getByLabelText("Balance threshold (USD)")).toHaveValue("6")
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  it("retains a typed budget through refresh without suspending the billing shell", async () => {
    const client = renderCard()
    await loaded()
    fireEvent.input(budgetInput(), { target: { value: "72" } })
    flush()
    let resolve!: (value: AutoTopUp) => void
    mocks.get.mockReturnValueOnce(
      new Promise<AutoTopUp>((done) => {
        resolve = done
      })
    )
    const refresh = client.resetQueries({ queryKey: ["autoTopUp"] })
    expect(screen.getByText("Billing shell")).toBeTruthy()
    expect(screen.queryByText("Outer suspended")).toBeNull()
    expect(budgetInput().value).toBe("72")
    resolve(configuration())
    await refresh
    expect(budgetInput().value).toBe("72")
  })
  it("clears the previous payer's draft and consent when the signed-in user changes", async () => {
    const [currentUser, setCurrentUser] = createSignal({ uid: "me" })
    authUser = currentUser
    renderCard()
    await loaded()
    fireEvent.input(budgetInput(), { target: { value: "72" } })
    flush()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    setCurrentUser({ uid: "other-user" })
    flush()
    await waitFor(() =>
      expect(screen.queryByLabelText("Monthly refill cap (USD)")).toBeNull()
    )
    await loaded()
    expect(budgetInput().value).toBe("100")
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
      false
    )
    expect(enableButton().disabled).toBe(true)
  })
  it.each([401, 403])(
    "drops revoked drafts and requires fresh consent after access returns (%s)",
    async (status) => {
      const client = renderCard()
      await loaded()
      fireEvent.input(screen.getByLabelText("Top-up amount (USD)"), {
        target: { value: "90" },
      })
      flush()
      fireEvent.input(screen.getByLabelText("Balance threshold (USD)"), {
        target: { value: "12" },
      })
      flush()
      fireEvent.input(budgetInput(), { target: { value: "200" } })
      flush()
      fireEvent.click(screen.getByRole("checkbox"))
      flush()
      mocks.get.mockRejectedValueOnce(new DittoHTTPError(status, "Denied"))
      await client.refetchQueries({ queryKey: ["autoTopUp"] })
      await waitFor(() =>
        expect(screen.queryByLabelText("Top-up amount (USD)")).toBeNull()
      )
      mocks.get.mockResolvedValue(
        configuration({
          amountCents: 3500,
          thresholdCents: 300,
          monthlyBudgetCents: 8000,
        })
      )
      fireEvent.click(screen.getByRole("button", { name: "Try again" }))
      flush()
      await loaded()
      expect(
        (screen.getByLabelText("Top-up amount (USD)") as HTMLInputElement).value
      ).toBe("35")
      expect(
        (screen.getByLabelText("Balance threshold (USD)") as HTMLInputElement)
          .value
      ).toBe("3")
      expect(budgetInput().value).toBe("80")
      expect(screen.getByRole("checkbox")).not.toBeChecked()
      expect(enableButton()).toBeDisabled()
      expect(mocks.patch).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("checkbox"))
      flush()
      fireEvent.click(enableButton())
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledWith(
          {
            enabled: true,
            amountCents: 3500,
            thresholdCents: 300,
            monthlyBudgetCents: 8000,
          },
          undefined
        )
      )
    }
  )
  it("does not load Stripe controls in native builds", () => {
    mocks.native = true
    renderCard()
    expect(screen.queryByText("Automatic credit top-ups")).toBeNull()
    expect(mocks.get).not.toHaveBeenCalled()
  })
  it.each([undefined, "org-1"])(
    "hides gated auto-top-up controls for payer %s without suspending ordinary billing",
    async (companyId) => {
      mocks.get.mockResolvedValue(configuration({ status: "unavailable" }))
      renderCard(companyId)
      await waitFor(() => {
        expect(mocks.get).toHaveBeenCalledWith(companyId)
        expect(screen.queryByText("Automatic credit top-ups")).toBeNull()
      })
      expect(screen.getByText("Billing shell")).toBeTruthy()
      expect(screen.queryByText("Outer suspended")).toBeNull()
      expect(screen.queryByRole("alert")).toBeNull()
      expect(mocks.patch).not.toHaveBeenCalled()
      expect(mocks.setup).not.toHaveBeenCalled()
    }
  )
  // DITTO-823 F2: while sales are paused the backend keeps stored consent and
  // accepts enabled:false, but the card hid everything, Disable included.
  it.each([undefined, "org-1"])(
    "keeps enabled consent visible and Disable usable for payer %s while sales are paused",
    async (companyId) => {
      mocks.get.mockResolvedValue(
        configuration({
          enabled: true,
          status: "unavailable",
          monthlyBudgetCents: 5000,
        })
      )
      // The update response does not carry the pause.
      mocks.patch.mockResolvedValue(configuration({ status: "ready" }))
      renderCard(companyId)
      const disable = await screen.findByRole("button", {
        name: "Disable auto-top-up",
      })
      expect(screen.getByText(/Auto-top-up is paused/)).toBeTruthy()
      // Enabling, editing and payment setup wait for sales to reopen.
      expect(
        screen.queryByRole("button", { name: "Edit auto-top-up" })
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: /payment method/ })
      ).toBeNull()
      expect(disable).toBeEnabled()
      fireEvent.click(disable)
      flush()
      await waitFor(() =>
        expect(mocks.patch).toHaveBeenCalledExactlyOnceWith(
          { enabled: false },
          companyId
        )
      )
      expect(
        await screen.findByText(
          "Auto-top-up is off. No automatic charges will be made."
        )
      ).toBeTruthy()
      // Still paused: no setup control comes back after the response.
      expect(
        screen.queryByRole("button", { name: "Set up auto-top-up" })
      ).toBeNull()
      expect(mocks.setup).not.toHaveBeenCalled()
    }
  )
  it("blocks actions if settings fail to load", async () => {
    mocks.get.mockRejectedValue(new Error("Unavailable"))
    renderCard()
    await screen.findByRole("alert")
    expect(
      screen.queryByRole("button", { name: "Enable auto-top-up" })
    ).toBeNull()
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  it("reopens setup at the limits step after returning from saving a card", async () => {
    sessionStorage.setItem(
      "ditto.autoTopUpSetupHandoff:me:personal",
      String(Date.now())
    )
    renderCard()
    // The form is open without a click, consent is still unchecked, and the
    // marker is consumed so a later visit starts collapsed again.
    await screen.findByRole("button", { name: "Enable auto-top-up" })
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(enableButton()).toBeDisabled()
    expect(
      sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
    ).toBeNull()
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  it("decides a setup return on fresh data, not a stale cached read", async () => {
    sessionStorage.setItem(
      "ditto.autoTopUpSetupHandoff:me:personal",
      String(Date.now())
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 60_000 } },
    })
    // Cached from before the Stripe trip: says on, and is stale.
    client.setQueryData(
      ["autoTopUp", "me", "personal"],
      configuration({
        enabled: true,
        status: "ready",
        monthlyBudgetCents: 5000,
      }),
      { updatedAt: Date.now() - 60_000 }
    )
    let resolveFresh: (value: AutoTopUp) => void = () => {}
    mocks.get.mockReturnValue(
      new Promise<AutoTopUp>((resolve) => (resolveFresh = resolve))
    )
    render(() => (
      <QueryClientProvider client={client}>
        <AutoTopUpCard />
      </QueryClientProvider>
    ))
    await screen.findByRole("button", { name: "Disable auto-top-up" })
    // Still fetching: the marker must survive the stale read.
    expect(
      sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
    ).not.toBeNull()
    resolveFresh(configuration({ paymentMethodReady: true }))
    await screen.findByRole("button", { name: "Enable auto-top-up" })
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(
      sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
    ).toBeNull()
  })
  it("re-reads after a setup return even when the cache is still fresh", async () => {
    sessionStorage.setItem(
      "ditto.autoTopUpSetupHandoff:me:personal",
      String(Date.now())
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 60_000 } },
    })
    // Read seconds before leaving for Stripe: inside staleTime, no card yet.
    client.setQueryData(
      ["autoTopUp", "me", "personal"],
      configuration({ paymentMethodReady: false }),
      { updatedAt: Date.now() - 5_000 }
    )
    mocks.get.mockResolvedValue(configuration({ paymentMethodReady: true }))
    render(() => (
      <QueryClientProvider client={client}>
        <AutoTopUpCard />
      </QueryClientProvider>
    ))
    await screen.findByText("Payment method saved.")
    expect(mocks.get).toHaveBeenCalled()
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(
      sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
    ).toBeNull()
    // A later poll (new data, so adopt really runs) leaves the form open.
    client.setQueryData(
      ["autoTopUp", "me", "personal"],
      configuration({ paymentMethodReady: true, monthlySpentCents: 2500 })
    )
    flush()
    expect(await screen.findByText(/\$25\.00/)).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Enable auto-top-up" })
    ).toBeVisible()
  })
  it("keeps the setup marker when the re-read fails", async () => {
    sessionStorage.setItem(
      "ditto.autoTopUpSetupHandoff:me:personal",
      String(Date.now())
    )
    mocks.get.mockRejectedValue(new Error("Unavailable"))
    renderCard()
    await screen.findByRole("alert")
    expect(
      screen.queryByRole("button", { name: "Enable auto-top-up" })
    ).toBeNull()
    expect(
      sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
    ).not.toBeNull()
  })
  it("consumes a setup return while auto-top-up is on, without reopening", async () => {
    mocks.get.mockResolvedValue(
      configuration({
        enabled: true,
        status: "ready",
        monthlyBudgetCents: 5000,
      })
    )
    sessionStorage.setItem(
      "ditto.autoTopUpSetupHandoff:me:personal",
      String(Date.now())
    )
    renderCard()
    await screen.findByRole("button", { name: "Disable auto-top-up" })
    // Consumed once the post-return re-read succeeds.
    await waitFor(() =>
      expect(
        sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
      ).toBeNull()
    )
    expect(
      screen.getByRole("button", { name: "Edit auto-top-up" })
    ).toHaveAttribute("aria-expanded", "false")
  })
  it("records the setup handoff only when Stripe opens", async () => {
    sessionStorage.clear()
    mocks.get.mockResolvedValue(configuration({ paymentMethodReady: false }))
    const assign = vi.fn()
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      assign,
    } as Location)
    mocks.setup.mockResolvedValue({ url: "https://checkout.stripe.com/setup" })
    try {
      renderCard()
      await loaded()
      fireEvent.click(
        screen.getByRole("button", { name: "Add payment method" })
      )
      flush()
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/setup")
      )
      expect(
        sessionStorage.getItem("ditto.autoTopUpSetupHandoff:me:personal")
      ).not.toBeNull()
    } finally {
      vi.restoreAllMocks()
    }
  })
  it("opens setup on request without consenting, once per request", async () => {
    sessionStorage.clear()
    const [request, setRequest] = createSignal(0)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AutoTopUpCard openRequest={request()} />
      </QueryClientProvider>
    ))
    const toggle = await screen.findByRole("button", {
      name: "Set up auto-top-up",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    setRequest(1)
    flush()
    await screen.findByRole("button", { name: "Enable auto-top-up" })
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    // Closing, then a server refresh, must not reopen it for the same request.
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }))
    flush()
    client.setQueryData(
      ["autoTopUp", "me", "personal"],
      configuration({ monthlySpentCents: 1 })
    )
    flush()
    expect(
      screen.queryByRole("button", { name: "Enable auto-top-up" })
    ).toBeNull()
    expect(mocks.patch).not.toHaveBeenCalled()
  })
  it("prefills the default threshold for unconfigured accounts with a non-zero server amount and zero threshold", async () => {
    mocks.get.mockResolvedValue(
      configuration({
        enabled: false,
        amountCents: 2500,
        thresholdCents: 0,
        monthlyBudgetCents: 0,
      })
    )
    renderCard()
    await loaded()
    expect(
      (screen.getByLabelText("Balance threshold (USD)") as HTMLInputElement)
        .value
    ).toBe("5")
    expect(
      (screen.getByLabelText("Top-up amount (USD)") as HTMLInputElement).value
    ).toBe("25")
    expect(budgetInput().value).toBe("100")
  })
  it("shows payment-in-progress feedback when status is pending even if pending flag is false", async () => {
    mocks.patch.mockResolvedValueOnce(
      configuration({
        enabled: true,
        status: "pending",
        pending: false,
        monthlyBudgetCents: 10_000,
      })
    )
    renderCard()
    await loaded()
    fireEvent.click(screen.getByRole("checkbox"))
    flush()
    fireEvent.click(enableButton())
    flush()
    expect(
      await screen.findByTestId("auto-top-up-saved-status")
    ).toHaveTextContent(
      "Auto-top-up is active and your limits are saved. A top-up payment is now in progress."
    )
    mocks.patch.mockResolvedValueOnce(
      configuration({
        enabled: true,
        status: "pending",
        pending: false,
        thresholdCents: 1000,
        monthlyBudgetCents: 10_000,
      })
    )
    fireEvent.input(screen.getByLabelText("Balance threshold (USD)"), {
      target: { value: "10" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    expect(
      await screen.findByTestId("auto-top-up-saved-status")
    ).toHaveTextContent("Changes saved. A top-up payment is now in progress.")
  })
  it("preserves a zero monthly budget for enabled configurations without fabricating a default", async () => {
    mocks.get.mockResolvedValue(
      configuration({
        enabled: true,
        status: "ready",
        amountCents: 2500,
        thresholdCents: 500,
        monthlyBudgetCents: 0,
      })
    )
    renderCard()
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit auto-top-up" })
    )
    flush()
    expect(budgetInput().value).toBe("0")
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()
  })
  it("shows payment-in-progress feedback ahead of charged confirmation when pending and spent both update", async () => {
    mocks.get.mockResolvedValue(
      configuration({
        enabled: true,
        status: "ready",
        monthlyBudgetCents: 10_000,
        monthlySpentCents: 0,
      })
    )
    mocks.patch.mockResolvedValueOnce(
      configuration({
        enabled: true,
        status: "pending",
        pending: true,
        thresholdCents: 1000,
        monthlyBudgetCents: 10_000,
        monthlySpentCents: 2500,
      })
    )
    renderCard()
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit auto-top-up" })
    )
    flush()
    fireEvent.input(screen.getByLabelText("Balance threshold (USD)"), {
      target: { value: "10" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    expect(
      await screen.findByTestId("auto-top-up-saved-status")
    ).toHaveTextContent("Changes saved. A top-up payment is now in progress.")
  })
  it.each(["failed", "payment_hold"] as const)(
    "clears stale charge confirmation when polling reports %s",
    async (nextStatus) => {
      mocks.patch.mockResolvedValueOnce(
        configuration({
          enabled: true,
          status: "ready",
          monthlyBudgetCents: 10_000,
          monthlySpentCents: 2500,
        })
      )
      const client = renderCard(undefined, 60_000)
      await loaded()
      fireEvent.click(screen.getByRole("checkbox"))
      flush()
      fireEvent.click(enableButton())
      flush()
      expect(
        await screen.findByTestId("auto-top-up-saved-status")
      ).toHaveTextContent("Charged $25.00 to top up your balance.")
      client.setQueryData(
        ["autoTopUp", "me", "personal"],
        configuration({
          enabled: true,
          status: nextStatus,
          monthlyBudgetCents: 10_000,
          monthlySpentCents: 2500,
        })
      )
      flush()
      await waitFor(() =>
        expect(
          screen.getByTestId("auto-top-up-saved-status")
        ).not.toHaveTextContent("Charged $25.00")
      )
    }
  )
})
