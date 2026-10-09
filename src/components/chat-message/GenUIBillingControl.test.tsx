import {
  fireEvent,
  render as renderSolid,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resourcesFixture } from "@/components/modals/Settings/resourceBilling.test.fixtures"
import { GenUIBillingControl } from "./GenUIBillingControl"
import type { GenUIBillingControl as BillingControl } from "./genUIProtocol"

let parentClient: QueryClient
const render = (ui: () => JSX.Element) =>
  renderSolid(() => (
    <QueryClientProvider client={parentClient}>{ui()}</QueryClientProvider>
  ))
const mocks = vi.hoisted(() => ({
  uid: "me",
  resources: vi.fn(),
  role: "owner",
  native: false,
  permissionState: "ready",
  fetching: (): boolean => false,
  readUID: undefined as (() => string) | undefined,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const uid = mocks.readUID?.() ?? mocks.uid
      return uid ? { uid } : undefined
    },
  }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/api/billingResources", async (original) => ({
  ...(await original<typeof import("@/api/billingResources")>()),
  getBillingResources: mocks.resources,
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get isSuccess() {
      return mocks.permissionState === "ready"
    },
    get isError() {
      return mocks.permissionState === "error"
    },
    get isFetching() {
      return mocks.fetching()
    },
    data: { companies: mocks.role ? [{ id: "org", role: mocks.role }] : [] },
  }),
}))
vi.mock("@/components/modals/Settings/ResourcePlanCard", () => ({
  default: (props: { companyId?: string; canManage: boolean }) => (
    <div
      data-testid="plans"
      data-scope={props.companyId ?? "personal"}
      data-manager={String(props.canManage)}
    >
      Account plan comparison
    </div>
  ),
}))
vi.mock("@/components/modals/Settings/ResourceUsageCard", () => ({
  default: (props: { companyId?: string }) => (
    <div data-testid="usage" data-scope={props.companyId ?? "personal"}>
      Account usage
    </div>
  ),
}))
vi.mock("@/components/modals/Settings/OrgSpendControlsCard", () => ({
  default: (props: { onFundingChanged?: () => void }) => (
    <div>
      Org caps
      <button onClick={() => props.onFundingChanged?.()}>
        Complete funding change
      </button>
    </div>
  ),
}))
vi.mock("@/components/modals/Settings/CreditTopUpCard", () => ({
  default: (props: { companyId?: string; showBalance: boolean }) => (
    <div
      data-testid="credits"
      data-scope={props.companyId ?? "personal"}
      data-show-balance={String(props.showBalance)}
    >
      Local credit purchase
    </div>
  ),
}))
vi.mock("@/components/modals/Settings/AutoTopUpCard", () => ({
  default: () => <div>Local auto-top-up controls</div>,
}))
vi.mock("@/components/modals/Settings/NativeRevenueCatBillingCard", () => ({
  default: () => <div>Existing native subscription controls</div>,
}))

describe("billing card account authority", () => {
  beforeEach(() => {
    parentClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    mocks.fetching = () => false
    mocks.uid = "me"
    mocks.readUID = undefined
    mocks.role = "owner"
    mocks.permissionState = "ready"
    mocks.native = false
    mocks.resources.mockReset().mockResolvedValue(resourcesFixture())
  })
  it.each(["pending", "error"])(
    "explains unresolved org permissions (%s) without denying the manager",
    async (state) => {
      mocks.permissionState = state
      mocks.resources.mockResolvedValue(
        resourcesFixture({ ownerFunded: false })
      )
      render(() => (
        <GenUIBillingControl
          control={{ kind: "billing", companyId: "org", view: "topup" }}
        />
      ))
      expect(
        await screen.findByText(
          state === "pending"
            ? "Checking organization billing permissions…"
            : "Organization billing permissions could not be verified. Refresh billing to try again."
        )
      ).toBeTruthy()
      expect(screen.queryByText(/Only the billing manager/)).toBeNull()
      expect(screen.queryByTestId("credits")).toBeNull()
    }
  )
  it.each(["", "viewer"])(
    "distinguishes missing org access from a member without billing authority (%s)",
    async (role) => {
      mocks.role = role
      mocks.resources.mockResolvedValue(
        resourcesFixture({ ownerFunded: false })
      )
      render(() => (
        <GenUIBillingControl
          control={{ kind: "billing", companyId: "org", view: "topup" }}
        />
      ))
      const message = role
        ? /Only the billing manager/
        : "This organization billing scope isn't available to your account."
      expect(await screen.findByText(message)).toBeTruthy()
      if (!role)
        expect(screen.queryByText(/Only the billing manager/)).toBeNull()
      expect(screen.queryByTestId("credits")).toBeNull()
      expect(screen.queryByText("Local auto-top-up controls")).toBeNull()
    }
  )
  it("keeps authorized top-up controls mounted during background company refetch", async () => {
    const [fetching, setFetching] = createSignal(false)
    mocks.fetching = fetching
    mocks.resources.mockResolvedValue(resourcesFixture({ ownerFunded: false }))
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", companyId: "org", view: "topup" }}
      />
    ))
    const credits = await screen.findByTestId("credits")
    setFetching(true)
    expect(screen.getByTestId("credits")).toBe(credits)
    expect(
      screen.queryByText("Checking organization billing permissions…")
    ).toBeNull()
    setFetching(false)
    expect(screen.getByTestId("credits")).toBe(credits)
  })
  it("adopts updated tool views without overwriting local navigation", async () => {
    const [control, setControl] = createSignal<BillingControl>({
      kind: "billing",
      view: "overview",
    })
    render(() => <GenUIBillingControl control={control()} />)
    expect(await screen.findByTestId("usage")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Usage" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
    expect(screen.getByTestId("plans")).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Compare plans" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Usage" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    setControl({ kind: "billing", view: "topup" })
    expect(await screen.findByTestId("credits")).toBeTruthy()
    expect(screen.queryByTestId("plans")).toBeNull()
  })
  it("does not request account data or expose payment controls while signed out", () => {
    mocks.uid = ""
    render(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "topup" }} />
    ))
    expect(screen.getByText(/Sign in to view current billing/)).toBeTruthy()
    expect(mocks.resources).not.toHaveBeenCalled()
    expect(screen.queryByTestId("credits")).toBeNull()
  })
  it("refreshes the app-wide billing cache after a fresh scoped financial read without touching another actor", async () => {
    const affected = ["billingResources", "me", "org"]
    const untouched = ["billingResources", "other", "org"]
    const orgCaps = ["orgSpendControls", "org", "me"]
    const otherCaps = ["orgSpendControls", "org", "other"]
    parentClient.setQueryData(affected, { old: true })
    parentClient.setQueryData(untouched, { old: true })
    parentClient.setQueryData(orgCaps, { old: true })
    parentClient.setQueryData(otherCaps, { old: true })
    parentClient.setQueryData(["companyCredits", "org"], { old: true })
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "overview", companyId: "org" }}
      />
    ))
    await screen.findByTestId("usage")
    await waitFor(() =>
      expect(parentClient.getQueryState(affected)?.isInvalidated).toBe(true)
    )
    expect(
      parentClient.getQueryState(["companyCredits", "org"])?.isInvalidated
    ).toBe(true)
    expect(parentClient.getQueryState(orgCaps)?.isInvalidated).toBe(true)
    expect(parentClient.getQueryState(otherCaps)?.isInvalidated).toBe(false)
    parentClient.setQueryData(orgCaps, { current: true })
    parentClient.setQueryData(affected, { current: true })
    expect(parentClient.getQueryState(affected)?.isInvalidated).toBe(false)
    fireEvent.click(
      screen.getByRole("button", { name: "Complete funding change" })
    )
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(parentClient.getQueryState(affected)?.isInvalidated).toBe(true)
    )
    expect(parentClient.getQueryState(untouched)?.isInvalidated).toBe(false)
    expect(parentClient.getQueryState(orgCaps)?.isInvalidated).toBe(true)
    expect(parentClient.getQueryState(otherCaps)?.isInvalidated).toBe(false)
  })
  it("bridges successful billing reads for the next account after a live account switch", async () => {
    const [uid, setUID] = createSignal("me")
    mocks.readUID = uid
    const first = ["billingResources", "me", "personal"]
    const next = ["billingResources", "next", "personal"]
    parentClient.setQueryData(first, { stale: true })
    parentClient.setQueryData(next, { stale: true })
    render(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "topup" }} />
    ))
    await screen.findByTestId("credits")
    await waitFor(() =>
      expect(parentClient.getQueryState(first)?.isInvalidated).toBe(true)
    )
    parentClient.setQueryData(first, { current: true })
    setUID("next")
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(parentClient.getQueryState(next)?.isInvalidated).toBe(true)
    )
    expect(parentClient.getQueryState(first)?.isInvalidated).toBe(false)
  })
  it("refreshes current account state on every opening and leaves financial controls idle", async () => {
    const first = render(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "overview" }} />
    ))
    expect(await screen.findByTestId("usage")).toHaveAttribute(
      "data-scope",
      "personal"
    )
    expect(mocks.resources).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(screen.queryByTestId("credits")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Credits and auto-top-up" })
    )
    expect(screen.getByTestId("credits")).toHaveAttribute(
      "data-show-balance",
      "true"
    )
    first.unmount()
    render(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "plans" }} />
    ))
    expect(await screen.findByTestId("plans")).toBeTruthy()
    expect(mocks.resources).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole("button", { name: "Refresh billing" }))
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(3))
  })
  it("keeps a co-owner's org card read-only when someone else funds the wallet", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "other-owner" })
    )
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "topup", companyId: "org" }}
      />
    ))
    expect(await screen.findByText(/Only the billing manager/)).toBeTruthy()
    expect(mocks.resources).toHaveBeenCalledExactlyOnceWith("org")
    expect(screen.queryByTestId("credits")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
    expect(screen.getByTestId("plans")).toHaveAttribute("data-manager", "false")
  })
  it("removes financial controls during an account switch until fresh access is verified", async () => {
    const [uid, setUID] = createSignal("me")
    mocks.readUID = uid
    let resolve: (value: ReturnType<typeof resourcesFixture>) => void = () => {}
    mocks.resources
      .mockResolvedValueOnce(resourcesFixture())
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done
          })
      )
    render(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "topup" }} />
    ))
    expect(await screen.findByTestId("credits")).toBeTruthy()
    setUID("different-account")
    expect(screen.queryByTestId("credits")).toBeNull()
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(2))
    resolve(resourcesFixture({ enabled: false }))
    expect(await screen.findByText(/unavailable for this account/)).toBeTruthy()
    expect(screen.queryByTestId("credits")).toBeNull()
  })
  it.each(["owner", "admin", "viewer"])(
    "keeps owner-funded spending fail-closed when the wallet owner UID is omitted (%s)",
    async (role) => {
      mocks.role = role
      mocks.resources.mockResolvedValue(
        resourcesFixture({ ownerFunded: true, fundingOwnerUID: undefined })
      )
      render(() => (
        <GenUIBillingControl
          control={{ kind: "billing", view: "topup", companyId: "org" }}
        />
      ))
      expect(await screen.findByText(/Only the billing manager/)).toBeTruthy()
      expect(screen.queryByTestId("credits")).toBeNull()
      expect(screen.queryByText("Local auto-top-up controls")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
      expect(screen.getByTestId("plans")).toHaveAttribute(
        "data-manager",
        "false"
      )
    }
  )
  it("uses the funding owner's org scope without exposing personal balance", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "me" })
    )
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "topup", companyId: "org" }}
      />
    ))
    expect(await screen.findByTestId("credits")).toHaveAttribute(
      "data-scope",
      "org"
    )
    expect(screen.getByTestId("credits")).toHaveAttribute(
      "data-show-balance",
      "false"
    )
  })
  it("never presents a payment form after the scoped billing request is denied", async () => {
    mocks.resources.mockRejectedValue(new Error("Forbidden"))
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "topup", companyId: "org" }}
      />
    ))
    expect(
      await screen.findByText(/Billing access could not be verified/)
    ).toBeTruthy()
    expect(screen.queryByTestId("credits")).toBeNull()
  })
  it("preserves native subscription controls instead of presenting Stripe actions", async () => {
    mocks.native = true
    render(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "plans" }} />
    ))
    expect(
      await screen.findByText("Existing native subscription controls")
    ).toBeTruthy()
    expect(screen.queryByTestId("plans")).toBeNull()
  })
  it("directs native organization plan changes to the web without exposing checkout", async () => {
    mocks.native = true
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "plans", companyId: "org" }}
      />
    ))
    expect(
      await screen.findByText(
        "Org plan changes are available in web billing controls."
      )
    ).toBeTruthy()
    expect(screen.queryByTestId("plans")).toBeNull()
    expect(
      screen.queryByText("Existing native subscription controls")
    ).toBeNull()
  })
  it("does not offer personal native credit purchases for an org wallet", async () => {
    mocks.native = true
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "me" })
    )
    render(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "topup", companyId: "org" }}
      />
    ))
    expect(
      await screen.findByText(/Org credit purchases are available in the web/)
    ).toBeTruthy()
    expect(screen.queryByTestId("credits")).toBeNull()
    expect(screen.queryByText("Local auto-top-up controls")).toBeNull()
  })
})
