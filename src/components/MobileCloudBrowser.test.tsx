import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, omit } from "solid-js"
import type { ComponentProps } from "@solidjs/web"
import { afterEach, describe, expect, it, vi } from "vitest"
import BrowserSurface from "./BrowserSurface"
import {
  type BrowserSession,
  createBrowserSession,
  type DesktopBrowserSnapshot,
  executeBrowserAction,
  getBrowserSnapshot,
  listBrowserTabs,
  suspendBrowserSession,
} from "@/api/browserSessions"
import { closeBrowser } from "@/hooks/useHomeScreen"

const [minimizedSig, setMinimizedSig] = createSignal(false)
const [streamingSig] = createSignal(false)
const [userControlSig, setUserControlSig] = createSignal(true)
const [mobileFlagSig, setMobileFlagSig] = createSignal(false)
const flagState = vi.hoisted(() => ({
  mobileCloudBrowser: false,
  localComputers: false,
}))
const setMobileCloudFlag = (enabled: boolean) => {
  flagState.mobileCloudBrowser = enabled
  setMobileFlagSig(enabled)
}
const requestedSessionState = vi.hoisted(() => ({
  current: undefined as BrowserSession | undefined,
  fresh: false,
}))

vi.mock("@/lib/toast", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}))
vi.mock("@/components/notifications/notificationList", () => ({
  getNotificationScopeRevision: () => 0,
  onNotificationScopeReset: vi.fn(),
}))
vi.mock("@/lib/liveDockObstacles", () => ({
  registerComposerOccluder: vi.fn(),
}))
vi.mock("@/components/ui/button", () => ({
  Button: (
    props: ComponentProps<"button"> & { variant?: string; size?: string }
  ) => <button {...omit(props, "variant", "size")} />,
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () => {
    if (flag === "mobile_cloud_browser") {
      return mobileFlagSig() || flagState.mobileCloudBrowser
    }
    if (flag === "local_computers") return flagState.localComputers
    return false
  },
}))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => streamingSig() }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "thread-1" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useComputers", () => ({
  useComputers: () => ({
    query: { isSuccess: false },
    computers: () => [],
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  browserOpen: () => true,
  browserMinimized: () => minimizedSig(),
  browserUserControl: () => userControlSig(),
  setBrowserUserControl: (next: boolean) => setUserControlSig(next),
  setBrowserMinimized: (next: boolean) => setMinimizedSig(next),
  clearRequestedBrowserSession: vi.fn(),
  closeBrowser: vi.fn(),
  requestedBrowserSession: () => requestedSessionState.current,
  requestedLocalComputer: () => undefined,
  consumeRequestedBrowserSessionFresh: () => {
    if (!requestedSessionState.fresh) return false
    requestedSessionState.fresh = false
    return true
  },
}))
vi.mock("@/api/browserSessions", async (importOriginal) => ({
  closedTabSwitchTabs: (
    await importOriginal<typeof import("@/api/browserSessions")>()
  ).closedTabSwitchTabs,
  isDesktopBrowserSession: (s?: { id?: string; mode?: string }) =>
    s?.mode === "desktop" || Boolean(s?.id?.startsWith("ditto-c-")),
  browserViewURL: (path: string, options?: { mobile?: boolean }) =>
    options?.mobile ? `${path}${path.includes("?") ? "&" : "?"}mobile=1` : path,
  createBrowserSession: vi.fn(),
  listBrowserTabs: vi.fn().mockResolvedValue([]),
  activateBrowserTab: vi.fn(),
  suspendBrowserSession: vi.fn().mockResolvedValue(undefined),
  transferBrowserClipboard: vi.fn(),
  getBrowserSnapshot: vi.fn(),
  executeBrowserAction: vi.fn(),
}))

const sampleDesktopSession: BrowserSession = {
  id: "ditto-c-mobile-1",
  viewUrl: "/api/v5/browser/sessions/ditto-c-mobile-1/view/?ticket=tk-1",
  mode: "desktop",
  page: { title: "Shop Cart", url: "https://shop.example/cart" },
}

const sampleSnapshot: DesktopBrowserSnapshot = {
  url: "https://shop.example/cart",
  title: "Shop Cart",
  text: "Your order summary:\n1x Mechanical Keyboard\nTotal: $120",
  textOffset: 0,
  textTotalChars: 55,
  textTruncated: false,
  elements: [
    {
      ref: "e1",
      tag: "input",
      role: "input",
      inputType: "text",
      label: "Promo code",
    },
    {
      ref: "e2",
      tag: "button",
      role: "button",
      label: "View specs",
    },
    {
      ref: "e3",
      tag: "input",
      role: "input",
      inputType: "password",
      label: "Account password",
      isSensitive: true,
    },
    {
      ref: "e4",
      tag: "button",
      role: "button",
      label: "Pay $120",
      isSubmit: true,
    },
  ],
  tabs: [
    {
      id: "0",
      url: "https://shop.example/cart",
      title: "Shop Cart",
      active: true,
    },
  ],
}

const setViewportWidth = (width: number) => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  })
  window.dispatchEvent(new Event("resize"))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  flagState.mobileCloudBrowser = false
  setMobileFlagSig(false)
  flagState.localComputers = false
  requestedSessionState.current = undefined
  requestedSessionState.fresh = false
  setMinimizedSig(false)
  setUserControlSig(true)
  setViewportWidth(1280)
  vi.mocked(listBrowserTabs).mockResolvedValue([])
  vi.mocked(suspendBrowserSession).mockResolvedValue(undefined)
  flush()
})

describe("MobileCloudBrowser layout gating", () => {
  it("keeps the legacy floating window on mobile when mobile_cloud_browser is OFF", async () => {
    setViewportWidth(390)
    flagState.mobileCloudBrowser = false
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(document.querySelector("iframe")).toBeTruthy()
    })
    expect(screen.queryByTestId("mobile-cloud-browser")).toBeNull()
    expect(getBrowserSnapshot).not.toHaveBeenCalled()
  })

  it("keeps the desktop floating window on wide viewports even when mobile_cloud_browser is ON", async () => {
    setViewportWidth(1280)
    flagState.mobileCloudBrowser = true
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(document.querySelector("iframe")).toBeTruthy()
    })
    expect(screen.queryByTestId("mobile-cloud-browser")).toBeNull()
    expect(getBrowserSnapshot).not.toHaveBeenCalled()
  })

  it("renders the full-bleed mobile-first sheet on phones when mobile_cloud_browser is ON", async () => {
    setViewportWidth(390)
    flagState.mobileCloudBrowser = true
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true
    vi.mocked(getBrowserSnapshot).mockResolvedValue(sampleSnapshot)

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(screen.getByTestId("mobile-cloud-browser")).toBeTruthy()
    })
    const section = document.querySelector(
      '[data-main-surface="browser"]'
    ) as HTMLElement
    expect(section.style.inset).toBe("0px")
    await waitFor(() => {
      expect(screen.getByText(/Your order summary/)).toBeTruthy()
    })
    expect(screen.getByTestId("mobile-browser-page-panel")).toBeTruthy()
    expect(screen.queryByTestId("mobile-browser-controls-panel")).toBeNull()
  })
})

describe("MobileCloudBrowser tap-to-act, approval gating, zoomable stream, and handoff", () => {
  it("separates page text from controls, executes reversible taps, and approval-gates form/pay actions", async () => {
    setViewportWidth(390)
    flagState.mobileCloudBrowser = true
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true
    vi.mocked(getBrowserSnapshot).mockResolvedValue(sampleSnapshot)
    vi.mocked(createBrowserSession).mockResolvedValue(sampleDesktopSession)

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(screen.getByText(/Your order summary/)).toBeTruthy()
    })

    // Switch to dedicated Controls panel so element list and page text never compete.
    fireEvent.click(screen.getByTestId("mobile-reader-tab-controls"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-browser-controls-panel")).toBeTruthy()
    })
    expect(screen.queryByTestId("mobile-browser-page-panel")).toBeNull()

    // Tap a reversible button chip -> executes immediately and updates page state.
    vi.mocked(executeBrowserAction).mockResolvedValueOnce({
      status: "succeeded",
      snapshot: {
        ...sampleSnapshot,
        text: "Specs: Hot-swappable switches, aluminum body.",
      },
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e2"))
    await waitFor(() => {
      expect(executeBrowserAction).toHaveBeenCalledWith(
        { action: "click", ref: "e2", targetLabel: "View specs" },
        { computerSessionId: "ditto-c-mobile-1" }
      )
      expect(screen.getByText("Tapped View specs")).toBeTruthy()
    })

    // Tap an approval-gated pay/submit chip -> backend returns awaiting_confirmation.
    vi.mocked(executeBrowserAction).mockResolvedValueOnce({
      status: "awaiting_confirmation",
      confirmationToken: "tok-pay-1",
      dryRun: {
        action: "click",
        targetLabel: "Pay $120",
        description:
          "This action (submitting a form) requires your confirmation before running.",
      },
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e4"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-browser-confirm-bar")).toBeTruthy()
    })
    expect(screen.getByText(/Confirm click: Pay \$120/)).toBeTruthy()

    // Cancel aborts without calling confirmation.
    fireEvent.click(screen.getByTestId("mobile-browser-confirm-cancel"))
    await waitFor(() => {
      expect(screen.queryByTestId("mobile-browser-confirm-bar")).toBeNull()
      expect(
        (screen.getByTestId("mobile-element-chip-e4") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    })

    // Re-tap and Confirm submits the exact server-issued confirmationToken.
    vi.mocked(executeBrowserAction)
      .mockResolvedValueOnce({
        status: "awaiting_confirmation",
        confirmationToken: "tok-pay-2",
        dryRun: {
          action: "click",
          targetLabel: "Pay $120",
          description: "This action requires your confirmation before running.",
        },
      })
      .mockResolvedValueOnce({
        status: "succeeded",
        snapshot: {
          ...sampleSnapshot,
          text: "Order confirmed.",
        },
      })

    fireEvent.click(screen.getByTestId("mobile-element-chip-e4"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-browser-confirm-approve")).toBeTruthy()
      expect(
        (
          screen.getByTestId(
            "mobile-browser-confirm-approve"
          ) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    })
    fireEvent.click(screen.getByTestId("mobile-browser-confirm-approve"))
    await waitFor(() => {
      expect(executeBrowserAction).toHaveBeenLastCalledWith(
        { confirmationToken: "tok-pay-2" },
        { computerSessionId: "ditto-c-mobile-1" }
      )
    })
  })

  it("masks protected password chips, clears input after send, and drives one-tap nav + zoomable stream + handoff", async () => {
    setViewportWidth(390)
    flagState.mobileCloudBrowser = true
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true
    vi.mocked(getBrowserSnapshot).mockResolvedValue(sampleSnapshot)
    vi.mocked(executeBrowserAction).mockResolvedValue({
      status: "succeeded",
      snapshot: sampleSnapshot,
    })

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(screen.getByTestId("mobile-cloud-browser")).toBeTruthy()
    })

    // Live view iframe is mounted once with mobile=1 and preserved across mode switches.
    const initialIframe = document.querySelector("iframe") as HTMLIFrameElement
    expect(initialIframe).toBeTruthy()
    expect(initialIframe.getAttribute("src")).toContain("mobile=1")

    // One-tap Back, Forward, Reload controls.
    fireEvent.click(screen.getByLabelText("Go back"))
    await waitFor(() => {
      expect(executeBrowserAction).toHaveBeenCalledWith(
        { action: "back" },
        { computerSessionId: "ditto-c-mobile-1" }
      )
      expect(screen.getByText("Went back")).toBeTruthy()
    })
    fireEvent.click(screen.getByLabelText("Go forward"))
    await waitFor(() => {
      expect(executeBrowserAction).toHaveBeenCalledWith(
        { action: "forward" },
        { computerSessionId: "ditto-c-mobile-1" }
      )
      expect(screen.getByText("Went forward")).toBeTruthy()
    })
    fireEvent.click(screen.getByLabelText("Reload page"))
    await waitFor(() => {
      expect(executeBrowserAction).toHaveBeenCalledWith(
        { action: "reload" },
        { computerSessionId: "ditto-c-mobile-1" }
      )
      expect(screen.getByText("Reloaded page")).toBeTruthy()
    })

    // Tap sensitive password chip -> input becomes type=password and clears on send.
    fireEvent.click(screen.getByTestId("mobile-reader-tab-controls"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-element-chip-e3")).toBeTruthy()
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e3"))
    const typeInput = screen.getByLabelText(
      "Type into cloud browser"
    ) as HTMLInputElement
    await waitFor(() => {
      expect(typeInput.type).toBe("password")
    })
    fireEvent.input(typeInput, { target: { value: "s3cr3t-value" } })
    const sendButton = screen.getByLabelText(
      "Send text to browser"
    ) as HTMLButtonElement
    await waitFor(() => {
      expect(sendButton.disabled).toBe(false)
    })
    fireEvent.click(sendButton)
    await waitFor(() => {
      expect(typeInput.value).toBe("")
      expect(executeBrowserAction).toHaveBeenCalledWith(
        {
          action: "type",
          ref: "e3",
          targetLabel: "Account password",
          text: "s3cr3t-value",
          clear: true,
          submit: false,
        },
        { computerSessionId: "ditto-c-mobile-1" }
      )
      expect(screen.getByText("Entered into protected field")).toBeTruthy()
    })

    // Switch to Live View: same iframe element stays mounted; zoom buttons post control messages.
    fireEvent.click(screen.getByTestId("mobile-browser-mode-stream"))
    expect(document.querySelector("iframe")).toBe(initialIframe)
    const postSpy = vi.fn()
    Object.defineProperty(initialIframe, "contentWindow", {
      configurable: true,
      value: { postMessage: postSpy },
    })
    fireEvent.click(screen.getByLabelText("Zoom in"))
    expect(postSpy).toHaveBeenCalledWith(
      { type: "ditto-desktop-control", action: "set-zoom", scale: 1.5 },
      window.location.origin
    )
    await waitFor(() => {
      expect(screen.getByLabelText("Reset zoom to fit").textContent).toBe(
        "150%"
      )
    })

    // Pan toggle works when zoomed in.
    fireEvent.click(screen.getByLabelText("Switch to pan mode"))
    expect(postSpy).toHaveBeenCalledWith(
      { type: "ditto-desktop-control", action: "set-pan-mode", enabled: true },
      window.location.origin
    )

    // One-tap takeover handoff checkpoints and closes.
    fireEvent.click(screen.getByTestId("mobile-browser-hand-back"))
    await waitFor(() => {
      expect(suspendBrowserSession).toHaveBeenCalledWith({
        computerSessionId: "ditto-c-mobile-1",
      })
      expect(closeBrowser).toHaveBeenCalled()
    })
  })

  it("clears pending confirmations on refresh and discards stale paginated fetches after an action snapshot", async () => {
    setViewportWidth(390)
    flagState.mobileCloudBrowser = true
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true

    const paginatedSnap: DesktopBrowserSnapshot = {
      ...sampleSnapshot,
      text: "Page one text.",
      textTruncated: true,
      nextOffset: 14,
    }
    let resolveLoadMore: ((v: DesktopBrowserSnapshot) => void) | undefined
    vi.mocked(getBrowserSnapshot)
      .mockResolvedValueOnce(paginatedSnap)
      .mockImplementationOnce(
        () =>
          new Promise<DesktopBrowserSnapshot>((resolve) => {
            resolveLoadMore = resolve
          })
      )
      .mockResolvedValueOnce(sampleSnapshot)

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(screen.getByText(/Page one text/)).toBeTruthy()
    })

    // Start Load more text, then run an action that returns a fresh snapshot
    // before the paginated fetch resolves. The stale continuation must be ignored.
    fireEvent.click(screen.getByText("Load more text"))
    vi.mocked(executeBrowserAction).mockResolvedValueOnce({
      status: "succeeded",
      snapshot: {
        ...sampleSnapshot,
        text: "Navigated page body.",
        textTruncated: false,
      },
    })
    fireEvent.click(screen.getByLabelText("Reload page"))
    await waitFor(() => {
      expect(screen.getByText(/Navigated page body/)).toBeTruthy()
    })
    resolveLoadMore?.({
      ...sampleSnapshot,
      text: "STALE_CONTINUATION_SHOULD_NOT_APPEND",
    })
    await Promise.resolve()
    expect(
      screen.queryByText(/STALE_CONTINUATION_SHOULD_NOT_APPEND/)
    ).toBeNull()

    // Trigger a pending confirmation, then tap Refresh: pending confirm must clear.
    fireEvent.click(screen.getByTestId("mobile-reader-tab-controls"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-element-chip-e4")).toBeTruthy()
    })
    vi.mocked(executeBrowserAction).mockResolvedValueOnce({
      status: "awaiting_confirmation",
      confirmationToken: "tok-refresh-clear",
      dryRun: {
        action: "click",
        targetLabel: "Pay $120",
        description: "Confirm payment.",
      },
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e4"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-browser-confirm-bar")).toBeTruthy()
    })
    fireEvent.click(screen.getByText("Refresh"))
    await waitFor(() => {
      expect(screen.queryByTestId("mobile-browser-confirm-bar")).toBeNull()
    })
  })

  it("clears selected input refs on refresh and reports missing confirmation tokens instead of success", async () => {
    setViewportWidth(390)
    flagState.mobileCloudBrowser = true
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true
    vi.mocked(getBrowserSnapshot).mockResolvedValue(sampleSnapshot)

    render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(screen.getByTestId("mobile-cloud-browser")).toBeTruthy()
    })

    // Select a protected input, then Refresh: selected input must clear so the
    // old ref cannot be reused on a renumbered snapshot.
    fireEvent.click(screen.getByTestId("mobile-reader-tab-controls"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-element-chip-e3")).toBeTruthy()
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e3"))
    const typeInput = screen.getByLabelText(
      "Type into cloud browser"
    ) as HTMLInputElement
    await waitFor(() => {
      expect(typeInput.type).toBe("password")
    })
    fireEvent.click(screen.getByText("Refresh"))
    await waitFor(() => {
      expect(typeInput.type).toBe("text")
    })

    // Missing confirmationToken on awaiting_confirmation reports an error
    // instead of falling through to the success path.
    vi.mocked(executeBrowserAction).mockResolvedValueOnce({
      status: "awaiting_confirmation",
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e4"))
    await waitFor(() => {
      expect(
        screen.getByText(/approval request could not be loaded/i)
      ).toBeTruthy()
    })
    expect(screen.queryByTestId("mobile-browser-confirm-bar")).toBeNull()
    expect(screen.queryByText(/Tapped Pay/)).toBeNull()

    // Resizing across the 768px breakpoint while a session is mounted must not
    // unmount the iframe or mutate its single-use ticket src.
    const mountedIframe = document.querySelector("iframe") as HTMLIFrameElement
    const initialSrc = mountedIframe.getAttribute("src")
    setViewportWidth(1280)
    window.dispatchEvent(new Event("resize"))
    setViewportWidth(390)
    window.dispatchEvent(new Event("resize"))
    expect(document.querySelector("iframe")).toBe(mountedIframe)
    expect(mountedIframe.getAttribute("src")).toBe(initialSrc)
  })

  it("clears buffered password text when clearing selected input, retains non-sensitive text on error, locks tabs while busy, and latches the mobile flag per session", async () => {
    setViewportWidth(390)
    setMobileCloudFlag(true)
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true
    const twoTabSnap: DesktopBrowserSnapshot = {
      ...sampleSnapshot,
      tabs: [
        {
          id: "tab-1",
          url: "https://shop.example/cart",
          title: "Shop Cart",
          active: true,
        },
        {
          id: "tab-2",
          url: "https://shop.example/help",
          title: "Help Center",
          active: false,
        },
      ],
    }
    vi.mocked(getBrowserSnapshot).mockResolvedValue(twoTabSnap)

    const firstRender = render(() => <BrowserSurface />)

    await waitFor(() => {
      expect(screen.getByTestId("mobile-reader-tab-controls")).toBeTruthy()
    })

    // 1. Typing into a sensitive field then clearing the target clears typeText
    // so switching back to type="text" never exposes the buffered password.
    fireEvent.click(screen.getByTestId("mobile-reader-tab-controls"))
    await waitFor(() => {
      expect(screen.getByTestId("mobile-element-chip-e3")).toBeTruthy()
    })
    fireEvent.click(screen.getByTestId("mobile-element-chip-e3"))
    const typeInput = screen.getByLabelText(
      "Type into cloud browser"
    ) as HTMLInputElement
    await waitFor(() => {
      expect(typeInput.type).toBe("password")
    })
    fireEvent.input(typeInput, { target: { value: "secret-before-clear" } })
    fireEvent.click(screen.getByLabelText("Clear selected input"))
    await waitFor(() => {
      expect(typeInput.type).toBe("text")
      expect(typeInput.value).toBe("")
    })

    // 2. Non-sensitive send failure preserves typed text for retry, while a
    // sensitive send failure still clears the input immediately.
    const sendButton = screen.getByLabelText(
      "Send text to browser"
    ) as HTMLButtonElement
    fireEvent.click(screen.getByTestId("mobile-element-chip-e1"))
    flush()
    fireEvent.input(typeInput, { target: { value: "SAVE20" } })
    flush()
    await waitFor(() => {
      expect(sendButton.disabled).toBe(false)
    })
    vi.mocked(executeBrowserAction).mockRejectedValueOnce(new Error("boom"))
    fireEvent.click(sendButton)
    await waitFor(() => {
      expect(screen.getByText(/Could not complete that action/i)).toBeTruthy()
    })
    expect(typeInput.value).toBe("SAVE20")

    fireEvent.click(screen.getByTestId("mobile-element-chip-e3"))
    flush()
    fireEvent.input(typeInput, { target: { value: "sensitive-fail" } })
    flush()
    await waitFor(() => {
      expect(sendButton.disabled).toBe(false)
    })
    vi.mocked(executeBrowserAction).mockRejectedValueOnce(new Error("boom"))
    fireEvent.click(sendButton)
    await waitFor(() => {
      expect(typeInput.value).toBe("")
    })

    // 3. Tab buttons are disabled while an action is in flight.
    let resolveAction:
      | ((v: { status: "succeeded"; snapshot: DesktopBrowserSnapshot }) => void)
      | undefined
    vi.mocked(executeBrowserAction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve
        })
    )
    fireEvent.click(screen.getByLabelText("Open tabs (2)"))
    flush()
    const tab2Button = screen.getByRole("tab", {
      name: "Help Center",
    }) as HTMLButtonElement
    expect(tab2Button.disabled).toBe(false)
    fireEvent.click(screen.getByLabelText("Reload page"))
    await waitFor(() => {
      expect(tab2Button.disabled).toBe(true)
    })
    resolveAction?.({ status: "succeeded", snapshot: twoTabSnap })
    await waitFor(() => {
      expect(tab2Button.disabled).toBe(false)
    })

    // 4. Toggling FLAG_MOBILE_CLOUD_BROWSER while a compact session is active
    // must keep the existing iframe mounted without replaying the ticket, while
    // a later session uses the updated flag.
    const activeIframe = document.querySelector("iframe") as HTMLIFrameElement
    const activeSrc = activeIframe.getAttribute("src")
    setMobileCloudFlag(false)
    flush()
    expect(document.querySelector("iframe")).toBe(activeIframe)
    expect(activeIframe.getAttribute("src")).toBe(activeSrc)
    expect(screen.getByTestId("mobile-cloud-browser")).toBeTruthy()
    firstRender.unmount()

    // Next session after flag turned off opens the legacy floating shell.
    requestedSessionState.current = sampleDesktopSession
    requestedSessionState.fresh = true
    render(() => <BrowserSurface />)
    await waitFor(() => {
      expect(document.querySelector("iframe")).toBeTruthy()
    })
    expect(screen.queryByTestId("mobile-cloud-browser")).toBeNull()
  })
})
