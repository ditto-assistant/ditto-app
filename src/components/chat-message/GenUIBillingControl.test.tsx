import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resourcesFixture } from "@/components/modals/Settings/resourceBilling.test.fixtures"
import { GenUIBillingControl } from "./GenUIBillingControl"
import type { GenUIBillingControl as BillingControl } from "./genUIProtocol"

const mocks = vi.hoisted(() => ({
  uid: "me",
  resources: vi.fn(),
  role: "owner",
  native: false,
  permissionState: "ready",
  fetching: (): boolean => false,
  readUID: undefined as (() => string) | undefined,
  extraBillingFetch: false,
  subscription: vi.fn(),
  mountCredits: vi.fn(),
}))
vi.mock("@/components/modals/Settings/UsageForecast", () => ({
  default: () => null,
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
  default: (props: { companyId?: string }) => {
    if (mocks.extraBillingFetch)
      useQuery(() => ({
        queryKey: ["resourceSubscription", "me", "personal"],
        queryFn: mocks.subscription,
      }))
    return (
      <div data-testid="usage" data-scope={props.companyId ?? "personal"}>
        Account usage
      </div>
    )
  },
}))
vi.mock("@/components/modals/Settings/OrgSpendControlsCard", () => ({
  default: (props: { onFundingChanged: () => void }) => (
    <button onClick={props.onFundingChanged}>Update org caps</button>
  ),
}))
vi.mock("@/components/modals/Settings/CreditTopUpCard", () => ({
  default: (props: { companyId?: string; showBalance: boolean }) => {
    mocks.mountCredits(props.companyId)
    return (
      <div
        data-testid="credits"
        data-scope={props.companyId ?? "personal"}
        data-show-balance={String(props.showBalance)}
      >
        Local credit purchase
      </div>
    )
  },
}))
vi.mock("@/components/modals/Settings/AutoTopUpCard", () => ({
  default: () => <div>Local auto-top-up controls</div>,
}))
vi.mock("@/components/modals/Settings/NativeRevenueCatBillingCard", () => ({
  default: () => <div>Existing native subscription controls</div>,
}))

const clients: QueryClient[] = []
function renderBilling(element: Parameters<typeof render>[0]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  return render(() => (
    <QueryClientProvider client={client}>{element()}</QueryClientProvider>
  ))
}

describe("billing card account authority", () => {
  beforeEach(() => {
    mocks.fetching = () => false
    mocks.uid = "me"
    mocks.readUID = undefined
    mocks.role = "owner"
    mocks.permissionState = "ready"
    mocks.native = false
    mocks.resources.mockReset().mockResolvedValue(resourcesFixture())
    mocks.extraBillingFetch = false
    mocks.subscription.mockReset().mockResolvedValue({ current: true })
    mocks.mountCredits.mockClear()
  })
  it.each(["success", "error"])(
    "never mounts financial controls from inactive destination cache before a fresh %s",
    async (outcome) => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      clients.push(client)
      client.setQueryData(
        ["billingResources", "me", "org"],
        resourcesFixture({ ownerFunded: false })
      )
      let finish!: (value: ReturnType<typeof resourcesFixture>) => void
      let fail!: (error: Error) => void
      const destination = new Promise<ReturnType<typeof resourcesFixture>>(
        (resolve, reject) => {
          finish = resolve
          fail = reject
        }
      )
      mocks.resources.mockImplementation((companyId?: string) =>
        companyId === "org" ? destination : Promise.resolve(resourcesFixture())
      )
      const [control, setControl] = createSignal<BillingControl>({
        kind: "billing",
        view: "topup",
      })
      render(() => (
        <QueryClientProvider client={client}>
          <GenUIBillingControl control={control()} />
        </QueryClientProvider>
      ))
      await screen.findByTestId("credits")
      mocks.mountCredits.mockClear()
      setControl({ kind: "billing", view: "topup", companyId: "org" })
      flush()
      await waitFor(() => expect(mocks.resources).toHaveBeenCalledWith("org"))
      expect(screen.queryByTestId("credits")).toBeNull()
      expect(mocks.mountCredits).not.toHaveBeenCalled()
      if (outcome === "success")
        finish(resourcesFixture({ enabled: false, ownerFunded: false }))
      else fail(new Error("fresh authority denied"))
      await screen.findByText(
        outcome === "success"
          ? /Only the billing manager/
          : /Billing access could not be verified/
      )
      expect(mocks.mountCredits).not.toHaveBeenCalled()
    }
  )
  it.each(["pending", "error"])(
    "explains unresolved org permissions (%s) without denying the manager",
    async (state) => {
      mocks.permissionState = state
      mocks.resources.mockResolvedValue(
        resourcesFixture({ ownerFunded: false })
      )
      renderBilling(() => (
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
      renderBilling(() => (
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
  it("keeps verified top-up controls mounted during a real billing refresh", async () => {
    const resources = resourcesFixture({ ownerFunded: false })
    mocks.resources.mockResolvedValue(resources)
    renderBilling(() => (
      <GenUIBillingControl
        control={{ kind: "billing", companyId: "org", view: "topup" }}
      />
    ))
    const credits = await screen.findByTestId("credits")
    let finish!: (value: typeof resources) => void
    mocks.resources.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    fireEvent.click(screen.getByRole("button", { name: "Refresh billing" }))
    flush()
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(2))
    expect(screen.getByTestId("credits")).toBe(credits)
    expect(screen.getByText("Local auto-top-up controls")).toBeTruthy()
    finish(resources)
    await waitFor(() =>
      expect(screen.queryByText("Checking account billing access…")).toBeNull()
    )
    expect(screen.getByTestId("credits")).toBe(credits)
  })
  it("keeps authorized top-up controls mounted during background company refetch", async () => {
    const [fetching, setFetching] = createSignal(false)
    mocks.fetching = fetching
    mocks.resources.mockResolvedValue(resourcesFixture({ ownerFunded: false }))
    renderBilling(() => (
      <GenUIBillingControl
        control={{ kind: "billing", companyId: "org", view: "topup" }}
      />
    ))
    const credits = await screen.findByTestId("credits")
    setFetching(true)
    flush()
    expect(screen.getByTestId("credits")).toBe(credits)
    expect(
      screen.queryByText("Checking organization billing permissions…")
    ).toBeNull()
    setFetching(false)
    flush()
    expect(screen.getByTestId("credits")).toBe(credits)
  })
  it("refreshes other active billing consumers after an org funding change", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce("before")
      .mockResolvedValue("after")
    function Consumer() {
      const query = useQuery(() => ({
        queryKey: ["companyUsage", "org", "me"],
        queryFn: load,
      }))
      return (
        <div data-testid="shared-billing">
          {query.isSuccess ? query.data : ""}
        </div>
      )
    }
    renderBilling(() => (
      <>
        <Consumer />
        <GenUIBillingControl
          control={{ kind: "billing", view: "overview", companyId: "org" }}
        />
      </>
    ))
    await screen.findByRole("button", { name: "Update org caps" })
    await waitFor(() => expect(load).toHaveBeenCalled())
    load.mockClear().mockResolvedValue("changed")
    fireEvent.click(screen.getByRole("button", { name: "Update org caps" }))
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("shared-billing")).toHaveTextContent("changed")
    )
    expect(load).toHaveBeenCalledOnce()
  })
  it("adopts updated tool views without overwriting local navigation", async () => {
    const [control, setControl] = createSignal<BillingControl>({
      kind: "billing",
      view: "overview",
    })
    renderBilling(() => <GenUIBillingControl control={control()} />)
    expect(await screen.findByTestId("usage")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Usage" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
    flush()
    expect(screen.getByTestId("plans")).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Compare plans" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Usage" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    setControl({ kind: "billing", view: "topup" })
    flush()
    expect(await screen.findByTestId("credits")).toBeTruthy()
    expect(screen.queryByTestId("plans")).toBeNull()
  })
  it("does not request account data or expose payment controls while signed out", () => {
    mocks.uid = ""
    renderBilling(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "topup" }} />
    ))
    expect(screen.getByText(/Sign in to view current billing/)).toBeTruthy()
    expect(mocks.resources).not.toHaveBeenCalled()
    expect(screen.queryByTestId("credits")).toBeNull()
  })
  it("refreshes once on opening without echoing ordinary billing fetches into new invalidations", async () => {
    mocks.extraBillingFetch = true
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const invalidate = vi.spyOn(client, "invalidateQueries")
    render(() => (
      <QueryClientProvider client={client}>
        <GenUIBillingControl control={{ kind: "billing", view: "overview" }} />
      </QueryClientProvider>
    ))
    await screen.findByTestId("usage")
    await waitFor(() => expect(mocks.subscription).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(
        client.getQueryState(["resourceSubscription", "me", "personal"])?.status
      ).toBe("success")
    )
    expect(invalidate).toHaveBeenCalledOnce()
  })
  it("refreshes current account state on every opening and leaves financial controls idle", async () => {
    const first = renderBilling(() => (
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
    flush()
    expect(screen.getByTestId("credits")).toHaveAttribute(
      "data-show-balance",
      "true"
    )
    first.unmount()
    renderBilling(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "plans" }} />
    ))
    expect(await screen.findByTestId("plans")).toBeTruthy()
    expect(mocks.resources).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole("button", { name: "Refresh billing" }))
    flush()
    await waitFor(() => expect(mocks.resources).toHaveBeenCalledTimes(3))
  })
  it("keeps a co-owner's org card read-only when someone else funds the wallet", async () => {
    mocks.resources.mockResolvedValue(
      resourcesFixture({ ownerFunded: true, fundingOwnerUID: "other-owner" })
    )
    renderBilling(() => (
      <GenUIBillingControl
        control={{ kind: "billing", view: "topup", companyId: "org" }}
      />
    ))
    expect(await screen.findByText(/Only the billing manager/)).toBeTruthy()
    expect(mocks.resources).toHaveBeenCalledExactlyOnceWith("org")
    expect(screen.queryByTestId("credits")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
    flush()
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
    renderBilling(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "topup" }} />
    ))
    expect(await screen.findByTestId("credits")).toBeTruthy()
    setUID("different-account")
    flush()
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
      renderBilling(() => (
        <GenUIBillingControl
          control={{ kind: "billing", view: "topup", companyId: "org" }}
        />
      ))
      expect(await screen.findByText(/Only the billing manager/)).toBeTruthy()
      expect(screen.queryByTestId("credits")).toBeNull()
      expect(screen.queryByText("Local auto-top-up controls")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
      flush()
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
    renderBilling(() => (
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
    renderBilling(() => (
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
    renderBilling(() => (
      <GenUIBillingControl control={{ kind: "billing", view: "plans" }} />
    ))
    expect(
      await screen.findByText("Existing native subscription controls")
    ).toBeTruthy()
    expect(screen.queryByTestId("plans")).toBeNull()
  })
  it("directs native organization plan changes to the web without exposing checkout", async () => {
    mocks.native = true
    renderBilling(() => (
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
    renderBilling(() => (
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
