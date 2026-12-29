import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "@/api/getUser"
import {
  MyStoreSubscriptionNotice,
  StoreSubscriptionNotice,
} from "@/components/billing/StoreSubscriptionNotice"

const mocks = vi.hoisted(() => ({
  user: {} as {
    data?: Partial<User>
    isSuccess: boolean
    isError: boolean
    isRefetchError: boolean
    fetchStatus: string
    dataUpdatedAt: number
  },
  getPlan: vi.fn(),
  ios: false,
  android: false,
  desktop: false,
  openExternalBrowser: vi.fn(),
  manageSheet: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useUser", () => ({ useUser: () => mocks.user }))
vi.mock("@/api/resourceSubscriptions", () => ({
  getResourceSubscription: mocks.getPlan,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/platform", () => ({
  isNativeIOSPlatform: () => mocks.ios,
  isNativeAndroidPlatform: () => mocks.android,
  isNativePlatform: () => mocks.ios || mocks.android,
  isDesktopApp: () => mocks.desktop,
}))
vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({ showManageSubscriptions: mocks.manageSheet }),
}))
vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: { openInExternalBrowser: mocks.openExternalBrowser },
}))

const APPLE = "Open App Store subscriptions"
const GOOGLE = "Open Google Play subscriptions"
const notice = () => screen.queryByTestId("store-subscription-notice")
const buttons = () =>
  screen.queryAllByRole("button").map((button) => button.textContent)

const free: Partial<User> = {
  billingProvider: "none",
  subscriptionStatus: "free",
  cancelAtPeriodEnd: false,
  planTier: 0,
}

/** `plan` is the answer that the settings page got `ageMs` ago. */
function renderMine(hasPlan = false, plan?: object, ageMs = 0) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  if (plan)
    client.setQueryData(["resourceSubscription", "u1", "personal"], plan, {
      updatedAt: Date.now() - ageMs,
    })
  render(() => (
    <QueryClientProvider client={client}>
      <MyStoreSubscriptionNotice hasPlan={hasPlan} />
    </QueryClientProvider>
  ))
  return () =>
    client.getQueryState(["resourceSubscription", "u1", "personal"])?.status
}

beforeEach(() => {
  mocks.user = {
    data: free,
    isSuccess: true,
    isError: false,
    isRefetchError: false,
    fetchStatus: "idle",
    dataUpdatedAt: Date.now(),
  }
  mocks.ios = mocks.android = mocks.desktop = false
  mocks.getPlan.mockReset().mockResolvedValue({ status: "none" })
  mocks.openExternalBrowser.mockReset().mockResolvedValue(undefined)
  mocks.manageSheet.mockReset().mockResolvedValue(undefined)
  mocks.notifyError.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
})

describe("MyStoreSubscriptionNotice", () => {
  it("shows nothing to somebody without a plan", async () => {
    renderMine(false, { status: "none" })
    expect(notice()).toBeNull()
  })

  it("trusts a plan that the server has just named over the billing data", async () => {
    const planStatus = renderMine(true)
    await waitFor(() => expect(planStatus()).toBe("success"))
    expect(notice()).toHaveTextContent("If you subscribed through an app store")
  })

  it("names the store that bills the person", async () => {
    mocks.user.data = {
      ...free,
      billingProvider: "revenuecat",
      subscriptionStatus: "active",
    }
    renderMine(false, { status: "native", nativeStore: "google_play" })
    expect(
      await screen.findByText(/your Google Play subscription/)
    ).toBeInTheDocument()
    expect(buttons()).toEqual([GOOGLE])
  })

  it("says that a web plan ends with the account", async () => {
    mocks.user.data = {
      ...free,
      billingProvider: "stripe",
      subscriptionStatus: "active",
    }
    mocks.getPlan.mockResolvedValue({ status: "active" })
    renderMine()
    expect(
      await screen.findByText(/^Your web plan is canceled with the account/)
    ).toBeInTheDocument()
  })

  it.each([
    ["no subscription", { status: "none" }],
    ["one store", { status: "native", nativeStore: "apple" }],
  ])(
    "keeps the notice as it is when a late answer says: %s",
    async (_name, answer) => {
      let respond = (_plan: object) => {}
      mocks.getPlan.mockReturnValue(
        new Promise((resolve) => {
          respond = resolve
        })
      )
      const planStatus = renderMine()
      const before = notice()?.textContent
      expect(before).toContain("If you subscribed through an app store")
      respond(answer)
      await waitFor(() => expect(planStatus()).toBe("success"))
      flush()
      expect(notice()?.textContent).toBe(before)
    }
  )

  it("corrects a stored answer that names the wrong store", async () => {
    mocks.getPlan.mockResolvedValue({ status: "native", nativeStore: "apple" })
    renderMine(false, { status: "native", nativeStore: "google_play" }, 60_000)
    expect(buttons()).toEqual([GOOGLE])
    await waitFor(() => expect(buttons()).toEqual([APPLE]))
    expect(notice()).toHaveTextContent("your App Store subscription")
  })

  it("says the careful sentence while the plan loads", () => {
    mocks.getPlan.mockReturnValue(new Promise(() => {}))
    renderMine()
    expect(notice()).toHaveTextContent("If you subscribed through an app store")
  })

  it("says the careful sentence when the plan can't be read", async () => {
    mocks.getPlan.mockRejectedValue(new Error("unsupported contract"))
    const planStatus = renderMine()
    await waitFor(() => expect(planStatus()).toBe("error"))
    expect(notice()).toHaveTextContent("If you subscribed through an app store")
  })

  it("says the careful sentence when the profile can't be read", async () => {
    mocks.user = {
      data: free,
      isSuccess: false,
      isError: true,
      isRefetchError: true,
      fetchStatus: "idle",
      dataUpdatedAt: Date.now(),
    }
    const planStatus = renderMine()
    await waitFor(() => expect(planStatus()).toBe("success"))
    expect(notice()).toHaveTextContent("If you subscribed through an app store")
  })
})

describe("opening the store", () => {
  const unsure = () =>
    render(() => <StoreSubscriptionNotice subscription={{ kind: "unsure" }} />)

  it("offers both stores on the web, each in a new tab", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    unsure()
    expect(buttons()).toEqual([APPLE, GOOGLE])
    await fireEvent.click(screen.getByRole("button", { name: APPLE }))
    await fireEvent.click(screen.getByRole("button", { name: GOOGLE }))
    expect(open.mock.calls.map((call) => call[0])).toEqual([
      "https://apps.apple.com/account/subscriptions",
      "https://play.google.com/store/account/subscriptions?package=ai.omniaura.ditto",
    ])
  })

  it.each([{ kind: "unsure" }, { kind: "store" }] as const)(
    "names no other store in the iPhone app when it isn't known: $kind",
    async (subscription) => {
      mocks.ios = true
      render(() => <StoreSubscriptionNotice subscription={subscription} />)
      expect(buttons()).toEqual([APPLE])
      expect(notice()).not.toHaveTextContent("Google")
      expect(notice()).toHaveTextContent("If you subscribed on another device")
      await fireEvent.click(screen.getByRole("button", { name: APPLE }))
      expect(mocks.manageSheet).toHaveBeenCalledOnce()
    }
  )

  it("sends a subscriber of the other store in the iPhone app to that device", () => {
    mocks.ios = true
    render(() => (
      <StoreSubscriptionNotice
        subscription={{ kind: "store", name: "google_play" }}
      />
    ))
    expect(buttons()).toEqual([])
    // Only the text: an empty row would leave a gap.
    expect(notice()?.children).toHaveLength(1)
    expect(notice()).not.toHaveTextContent("Google")
    expect(notice()).toHaveTextContent(
      "Your subscription was bought on another device"
    )
  })

  it("adds no other device for a known App Store subscription", () => {
    mocks.ios = true
    render(() => (
      <StoreSubscriptionNotice
        subscription={{ kind: "store", name: "apple" }}
      />
    ))
    expect(buttons()).toEqual([APPLE])
    expect(notice()).not.toHaveTextContent("another device")
  })

  it("puts its own store first on Android, outside the app", async () => {
    mocks.android = true
    unsure()
    expect(buttons()).toEqual([GOOGLE, APPLE])
    await fireEvent.click(screen.getByRole("button", { name: GOOGLE }))
    expect(mocks.openExternalBrowser).toHaveBeenCalledWith({
      url: expect.stringContaining("play.google.com"),
    })
  })

  it("leads an App Store subscriber on Android to Apple's page", async () => {
    mocks.android = true
    render(() => (
      <StoreSubscriptionNotice
        subscription={{ kind: "store", name: "apple" }}
      />
    ))
    await fireEvent.click(screen.getByRole("button", { name: APPLE }))
    expect(mocks.openExternalBrowser).toHaveBeenCalledWith({
      url: "https://apps.apple.com/account/subscriptions",
    })
  })

  it("uses the system browser on desktop and reports a failure", async () => {
    mocks.desktop = true
    const openExternal = vi.fn().mockResolvedValue({ ok: false })
    Object.assign(window, { dittoDesktop: { openExternal } })
    unsure()
    await fireEvent.click(screen.getByRole("button", { name: APPLE }))
    expect(openExternal).toHaveBeenCalledOnce()
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
  })
})
