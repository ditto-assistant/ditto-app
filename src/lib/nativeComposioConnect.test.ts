import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Listener = (event: { url?: string }) => void

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, Listener>(),
  openInWebView: vi.fn(async () => undefined),
  openInSystemBrowser: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
  native: true,
}))

vi.mock("@capacitor/inappbrowser", () => ({
  DefaultWebViewOptions: { android: {}, iOS: {} },
  DefaultSystemBrowserOptions: {},
  iOSViewStyle: { FULL_SCREEN: "FULL_SCREEN" },
  InAppBrowser: {
    addListener: vi.fn(async (name: string, listener: Listener) => {
      mocks.listeners.set(name, listener)
      return {
        remove: async () => {
          if (mocks.listeners.get(name) === listener)
            mocks.listeners.delete(name)
        },
      }
    }),
    openInWebView: mocks.openInWebView,
    openInSystemBrowser: mocks.openInSystemBrowser,
    close: mocks.close,
  },
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.native,
}))

import {
  COMPOSIO_CALLBACK_PARAM,
  openComposioConnectPopup,
} from "@/lib/composioConnectFlow"
import {
  isComposioCallbackURL,
  NATIVE_COMPOSIO_CALLBACK_PARAM,
  needsSystemBrowser,
  openNativeComposioConnectWindow,
} from "./nativeComposioConnect"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const CALLBACK =
  "https://app.heyditto.ai/settings/apps?composio_connection=complete"

beforeEach(() => {
  mocks.listeners.clear()
  mocks.native = true
  vi.clearAllMocks()
})

afterEach(() => {
  // Leave no handle active between tests.
  openNativeComposioConnectWindow("reset").close()
})

describe("openComposioConnectPopup in the native app (FB-27)", () => {
  it("returns a handle instead of a null popup, without calling window.open", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const handle = openComposioConnectPopup("jira")
    expect(handle).not.toBeNull()
    expect(handle?.closed).toBe(false)
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it("still uses a real popup on the web and reports a blocked one", () => {
    mocks.native = false
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    expect(openComposioConnectPopup("jira")).toBeNull()
    expect(open).toHaveBeenCalledTimes(1)
    open.mockRestore()
  })
})

describe("openNativeComposioConnectWindow", () => {
  it("opens the minted Jira link in the in-app WebView", async () => {
    const handle = openNativeComposioConnectWindow("jira", {
      closeButtonText: "Cancel",
    })
    expect(mocks.openInWebView).not.toHaveBeenCalled()
    handle.location.href = "https://backend.composio.dev/link/abc"
    await settle()
    expect(mocks.openInWebView).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://backend.composio.dev/link/abc",
        options: expect.objectContaining({ closeButtonText: "Cancel" }),
      })
    )
    expect(mocks.openInSystemBrowser).not.toHaveBeenCalled()
    expect(handle.closed).toBe(false)
  })

  it("closes itself and reports closed when the flow reaches Ditto's callback", async () => {
    const onReturn = vi.fn()
    const handle = openNativeComposioConnectWindow("jira", { onReturn })
    handle.location.href = "https://backend.composio.dev/link/abc"
    await settle()

    mocks.listeners.get("browserPageNavigationCompleted")?.({
      url: "https://auth.atlassian.com/authorize?x=1",
    })
    expect(handle.closed).toBe(false)

    mocks.listeners.get("browserPageNavigationCompleted")?.({ url: CALLBACK })
    expect(handle.closed).toBe(true)
    expect(onReturn).toHaveBeenCalledWith("callback")
    await settle()
    expect(mocks.close).toHaveBeenCalled()
  })

  it("reports closed when the person dismisses the sheet", async () => {
    const onReturn = vi.fn()
    const handle = openNativeComposioConnectWindow("jira", { onReturn })
    handle.location.href = "https://backend.composio.dev/link/abc"
    await settle()
    mocks.listeners.get("browserClosed")?.({})
    expect(handle.closed).toBe(true)
    expect(onReturn).toHaveBeenCalledTimes(1)
    expect(onReturn).toHaveBeenCalledWith("dismissed")
  })

  it("uses the system browser for Google, which refuses embedded WebViews", async () => {
    const handle = openNativeComposioConnectWindow("gmail")
    handle.location.href = "https://backend.composio.dev/link/g"
    await settle()
    expect(mocks.openInSystemBrowser).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://backend.composio.dev/link/g" })
    )
    expect(mocks.openInWebView).not.toHaveBeenCalled()
  })

  it("never presents a link for a flow the caller already closed", async () => {
    const handle = openNativeComposioConnectWindow("jira")
    handle.close()
    handle.location.href = "https://backend.composio.dev/link/abc"
    await settle()
    expect(mocks.openInWebView).not.toHaveBeenCalled()
    expect(handle.closed).toBe(true)
  })

  it("ends the flow when the browser fails to open", async () => {
    mocks.openInWebView.mockRejectedValueOnce(new Error("no browser"))
    const handle = openNativeComposioConnectWindow("jira")
    handle.location.href = "https://backend.composio.dev/link/abc"
    await settle()
    expect(handle.closed).toBe(true)
  })
})

describe("helpers", () => {
  it("keeps the callback marker in step with composioConnectFlow", () => {
    expect(NATIVE_COMPOSIO_CALLBACK_PARAM).toBe(COMPOSIO_CALLBACK_PARAM)
  })

  it("recognizes the callback on any origin and nothing else", () => {
    expect(isComposioCallbackURL(CALLBACK)).toBe(true)
    expect(
      isComposioCallbackURL(
        "https://v2.heyditto.ai/settings/apps?composio_connection=complete"
      )
    ).toBe(true)
    expect(isComposioCallbackURL("https://auth.atlassian.com/")).toBe(false)
    expect(isComposioCallbackURL(undefined)).toBe(false)
    expect(isComposioCallbackURL("not a url")).toBe(false)
  })

  it("routes only Google toolkits to the system browser", () => {
    expect(needsSystemBrowser("gmail")).toBe(true)
    expect(needsSystemBrowser("googlecalendar")).toBe(true)
    expect(needsSystemBrowser("google-workspace")).toBe(true)
    expect(needsSystemBrowser("jira")).toBe(false)
    expect(needsSystemBrowser("confluence")).toBe(false)
  })
})
