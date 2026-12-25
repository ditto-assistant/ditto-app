import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Errored, flush, omit } from "solid-js"
import type { ComponentProps } from "@solidjs/web"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import BrowserSurface, {
  liveViewReconnectDelay,
  measureComposerTop,
} from "./BrowserSurface"
import {
  activateBrowserTab,
  createBrowserSession,
  listBrowserTabs,
  suspendBrowserSession,
  transferBrowserClipboard,
} from "@/api/browserSessions"
import {
  clearRequestedBrowserSession,
  closeBrowser,
} from "@/hooks/useHomeScreen"
import { computerDock } from "@/lib/computerDock"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"

const browserOpenState = vi.hoisted(() => ({ current: true }))
const browserMinimizedState = vi.hoisted(() => ({ current: false }))
const [minimizedSig, setMinimizedSig] = createSignal(false)
const [streamingSig, setStreamingSig] = createSignal(false)
const [userControlSig, setUserControlSig] = createSignal(true)
const [requestedLocalComputerSig, setRequestedLocalComputerSig] = createSignal<
  | {
      computerId: string
      computerName?: string
    }
  | undefined
>(undefined)
const [localComputersFlagSig, setLocalComputersFlagSig] = createSignal(false)

const requestedSessionState = vi.hoisted(() => ({
  current: undefined as
    | {
        id: string
        viewUrl: string
        mode?: "browser" | "desktop"
        egress?: {
          mode: "desktop" | "cloud"
          fallback?: boolean
          reason?: string
          timezone?: string
          locale?: string
        }
        page: { title: string; url: string }
      }
    | undefined,
  fresh: false,
}))

const feedback = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  scope: 0,
}))
vi.mock("@/lib/toast", () => ({
  toast: {
    info: feedback.info,
    success: feedback.success,
    error: feedback.error,
  },
}))
vi.mock("@/components/notifications/notificationList", () => ({
  getNotificationScopeRevision: () => feedback.scope,
  onNotificationScopeReset: vi.fn(),
}))

vi.mock("@/api/browserSessions", async (importOriginal) => ({
  closedTabSwitchTabs: (
    await importOriginal<typeof import("@/api/browserSessions")>()
  ).closedTabSwitchTabs,
  createBrowserSession: vi.fn(),
  isDesktopBrowserSession: (s?: { id?: string; mode?: string }) => {
    if (!s) return false
    if (s.mode === "desktop") return true
    if (s.mode === "browser") return false
    return s.id?.startsWith("ditto-c-") ?? false
  },
  listBrowserTabs: vi.fn().mockResolvedValue([]),
  activateBrowserTab: vi.fn(),
  browserViewURL: (path: string, options?: { mobile?: boolean }) =>
    options?.mobile ? `${path}${path.includes("?") ? "&" : "?"}mobile=1` : path,
  suspendBrowserSession: vi.fn().mockResolvedValue(undefined),
  transferBrowserClipboard: vi.fn(),
  getBrowserSnapshot: vi.fn().mockResolvedValue({
    url: "https://example.com",
    title: "Example",
    text: "Example content",
    textOffset: 0,
    textTotalChars: 15,
    textTruncated: false,
    elements: [],
    tabs: [],
  }),
  executeBrowserAction: vi.fn().mockResolvedValue({ status: "succeeded" }),
}))
const openVault = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: openVault,
  browserOpen: () => browserOpenState.current,
  browserMinimized: () => minimizedSig(),
  browserUserControl: () => userControlSig(),
  setBrowserUserControl: (next: boolean) => setUserControlSig(next),
  setBrowserMinimized: (next: boolean) => {
    browserMinimizedState.current = next
    setMinimizedSig(next)
  },
  clearRequestedBrowserSession: vi.fn(() => {
    requestedSessionState.current = undefined
    requestedSessionState.fresh = false
  }),
  closeBrowser: vi.fn(),
  requestedBrowserSession: () => requestedSessionState.current,
  requestedLocalComputer: () => requestedLocalComputerSig(),
  consumeRequestedBrowserSessionFresh: () => {
    if (!requestedSessionState.fresh) return false
    requestedSessionState.fresh = false
    return true
  },
}))
// Keep these window tests independent of the separately migrated UI primitives.
vi.mock("@/components/ui/button", () => ({
  Button: (
    props: ComponentProps<"button"> & { variant?: string; size?: string }
  ) => <button {...omit(props, "variant", "size")} />,
}))
const localComputersFlagState = vi.hoisted(() => ({ enabled: false }))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag?: string) => () =>
    flag === "local_computers"
      ? localComputersFlagSig() || localComputersFlagState.enabled
      : false,
}))
vi.mock("@/components/computers/LocalComputerLiveView", () => ({
  LocalComputerLiveView: (props: {
    computerId: string
    computerName?: string
  }) => (
    <div
      data-testid="local-computer-live-view-stub"
      data-computer-id={props.computerId}
    >
      {props.computerName || "Local Mac"}
    </div>
  ),
}))
vi.mock("@/components/computers/ComputerHeaderPicker", () => ({
  ComputerHeaderPicker: () => (
    <button
      type="button"
      data-computer-picker="true"
      data-testid="browser-computer-picker"
    >
      MacBook Pro
    </button>
  ),
}))
const computerStatusState = vi.hoisted(() => ({
  // undefined: the computers list has not answered yet.
  cloudRunning: undefined as boolean | undefined,
  enabledCalls: [] as boolean[],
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
  useComputers: (
    _thread: () => string,
    _kg: () => string,
    enabled: () => boolean
  ) => ({
    query: {
      get isFetching() {
        return computerStatusState.cloudRunning === undefined
      },
      get isSuccess() {
        computerStatusState.enabledCalls.push(enabled())
        return computerStatusState.cloudRunning !== undefined
      },
    },
    computers: () =>
      computerStatusState.cloudRunning === undefined
        ? []
        : [
            {
              id: "cloud:1",
              kind: "cloud",
              presence: computerStatusState.cloudRunning
                ? "running"
                : "offline",
              cloud: {
                available: true,
                running: computerStatusState.cloudRunning,
              },
            },
          ],
  }),
}))
vi.mock("@/lib/liveDockObstacles", () => ({
  registerComposerOccluder: vi.fn(),
}))

const disconnectLiveView = () => {
  const iframe = document.querySelector("iframe") as HTMLIFrameElement | null
  fireEvent(
    window,
    new MessageEvent("message", {
      data: "browserbase-disconnected",
      origin: "https://www.browserbase.com",
      source: iframe?.contentWindow ?? null,
    })
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  browserOpenState.current = true
  browserMinimizedState.current = false
  setMinimizedSig(false)
  setUserControlSig(true)
  setStreamingSig(false)
  document.body.classList.remove("kb-open", "ios-keyboard-open")
  requestedSessionState.current = undefined
  requestedSessionState.fresh = false
  computerStatusState.cloudRunning = undefined
  computerStatusState.enabledCalls = []
  vi.mocked(listBrowserTabs).mockResolvedValue([])
  vi.mocked(transferBrowserClipboard).mockReset()
  feedback.scope = 0
  localComputersFlagState.enabled = false
  setLocalComputersFlagSig(false)
  setRequestedLocalComputerSig(undefined)
  flush()
})

describe("BrowserSurface connection failures", () => {
  it("keeps chat mounted while the browser session is pending", async () => {
    let resolve!: (
      session: Awaited<ReturnType<typeof createBrowserSession>>
    ) => void
    vi.mocked(createBrowserSession).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    render(() => (
      <>
        <textarea aria-label="Chat draft" />
        <BrowserSurface />
      </>
    ))
    const draft = screen.getByRole("textbox", { name: "Chat draft" })
    draft.focus()
    flush()
    expect(
      screen.getByRole("button", { name: "Close live view" })
    ).toBeInTheDocument()
    expect(document.activeElement).toBe(draft)
    resolve({
      id: "qa",
      viewUrl: "/view",
      page: { url: "about:blank", title: "" },
    })
    await screen.findByTitle("Remote browser control")
    expect(screen.getByRole("textbox", { name: "Chat draft" })).toBe(draft)
    expect(document.activeElement).toBe(draft)
  })

  it("says it is starting the computer when Take control finds it recreated", () => {
    // The card's computer reached its lifetime and this request recreates it.
    computerStatusState.cloudRunning = false
    requestedSessionState.current = {
      id: "ditto-c-recycled",
      viewUrl: "",
      mode: "desktop",
      page: { title: "Desktop", url: "https://example.com" },
    }
    vi.mocked(createBrowserSession).mockReturnValueOnce(new Promise(() => {}))
    render(() => <BrowserSurface />)
    flush()
    expect(screen.getByText("Starting your computer…")).toBeInTheDocument()
    expect(
      screen.getByText(/a fresh computer can take up to a minute/)
    ).toBeInTheDocument()
    expect(screen.queryByText("Connecting to your computer…")).toBeNull()
    expect(computerStatusState.enabledCalls).toContain(true)
  })

  it("claims neither connecting nor starting before the computer status is known", () => {
    requestedSessionState.current = {
      id: "ditto-c-unknown",
      viewUrl: "",
      mode: "desktop",
      page: { title: "Desktop", url: "https://example.com" },
    }
    vi.mocked(createBrowserSession).mockReturnValueOnce(new Promise(() => {}))
    render(() => <BrowserSurface />)
    flush()
    expect(screen.getByText("Opening your computer…")).toBeInTheDocument()
    expect(screen.queryByText("Connecting to your computer…")).toBeNull()
    expect(screen.queryByText("Starting your computer…")).toBeNull()
  })

  it("shows boot and connect progress instead of a black window", async () => {
    const desktopSession = {
      id: "ditto-c-booting",
      viewUrl: "/api/v5/browser/sessions/ditto-c-booting/view/?ticket=t1",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.current = { ...desktopSession, viewUrl: "" }
    let resolve!: (
      session: Awaited<ReturnType<typeof createBrowserSession>>
    ) => void
    vi.mocked(createBrowserSession).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    // The server says this chat's computer is already up: a plain connect.
    computerStatusState.cloudRunning = true
    render(() => <BrowserSurface />)
    flush()
    expect(screen.getByText("Connecting to your computer…")).toBeInTheDocument()
    expect(screen.getByText(/getting the live view ready/)).toBeInTheDocument()
    expect(screen.queryByText(/a fresh computer/)).toBeNull()

    resolve(desktopSession)
    const iframe = (await screen.findByTitle(
      "Remote computer desktop"
    )) as HTMLIFrameElement
    expect(screen.queryByText("Connecting to your computer…")).toBeNull()
    expect(screen.getByText("Connecting to the desktop…")).toBeInTheDocument()

    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "connected" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await waitFor(() =>
      expect(screen.queryByText("Connecting to the desktop…")).toBeNull()
    )
  })

  it("mints a fresh desktop ticket when the view reports an expired ticket", async () => {
    const first = {
      id: "ditto-c-expired",
      viewUrl: "/api/v5/browser/sessions/ditto-c-expired/view/?ticket=t1",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.current = { ...first, viewUrl: "" }
    vi.mocked(createBrowserSession)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({
        ...first,
        viewUrl: first.viewUrl.replace("t1", "t2"),
      })
      .mockResolvedValue({
        ...first,
        viewUrl: first.viewUrl.replace("t1", "t3"),
      })
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote computer desktop")
    expect(createBrowserSession).toHaveBeenCalledTimes(1)
    // The keyed view remounts its iframe for each fresh ticket, so always send
    // from the frame currently on screen.
    const expire = () => {
      const iframe = screen.getByTitle(
        "Remote computer desktop"
      ) as HTMLIFrameElement
      fireEvent(
        window,
        new MessageEvent("message", {
          data: { type: "ditto-desktop-state", state: "expired" },
          origin: window.location.origin,
          source: iframe.contentWindow,
        })
      )
    }
    const onTicket = (ticket: string) =>
      waitFor(() =>
        expect(
          screen.getByTitle("Remote computer desktop").getAttribute("src")
        ).toContain(ticket)
      )
    expire()
    await onTicket("t2")
    expire()
    await onTicket("t3")
    expect(createBrowserSession).toHaveBeenCalledTimes(3)
    expire()
    // Past the quick ticket retries the window backs off instead of stopping:
    // it says it is reconnecting and tries again without a click.
    await screen.findByText(/Reconnecting automatically/)
    expect(createBrowserSession).toHaveBeenCalledTimes(3)
    await waitFor(() => expect(createBrowserSession).toHaveBeenCalledTimes(4), {
      timeout: 3_000,
    })
  })

  it("stops polling tabs when the browser window unmounts", async () => {
    const clearInterval = vi.spyOn(window, "clearInterval")
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "about:blank", title: "" },
    })
    const view = render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")
    view.unmount()
    expect(clearInterval).toHaveBeenCalled()
    clearInterval.mockRestore()
  })

  it("preserves the single-use-ticket iframe across minimize and restore", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view?ticket=single-use",
      page: { url: "about:blank", title: "" },
    })
    render(() => <BrowserSurface />)
    const iframe = await screen.findByTitle("Remote browser control")
    fireEvent.click(screen.getByRole("button", { name: "Minimize live view" }))
    flush()
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
    // The same frame becomes the thumbnail: it stays laid out, but takes no
    // clicks or focus until the view opens again.
    const panel = iframe.parentElement as HTMLElement
    expect(panel).toHaveStyle({ width: "77px", "pointer-events": "none" })
    expect(panel).toHaveAttribute("inert")
    expect(screen.queryByText(/Live view interrupted/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Open live view/ }))
    flush()
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
    expect(panel).not.toHaveStyle({ width: "77px" })
    expect(panel).not.toHaveAttribute("inert")
    expect(createBrowserSession).toHaveBeenCalledTimes(1)
  })

  // The same element is not enough: a browser reloads a frame that is moved in
  // the page, and the reload finds the single-use ticket already spent.
  it("never moves the live frame when the chrome around it changes", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view?ticket=single-use",
      page: { url: "about:blank", title: "" },
    })
    render(() => <BrowserSurface />)
    const iframe = await screen.findByTitle("Remote browser control")
    const moves = new MutationObserver(() => {})
    moves.observe(document.body, { childList: true, subtree: true })
    const timesMoved = () =>
      moves
        .takeRecords()
        .flatMap((record) => [...record.removedNodes])
        .filter((node) => node.contains(iframe)).length

    for (const name of [
      "Minimize live view",
      /^Open live view/,
      "Full screen",
      "Exit full screen",
    ]) {
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
      expect(screen.getByTitle("Remote browser control")).toBe(iframe)
      expect(timesMoved(), `moved by ${name}`).toBe(0)
    }
    moves.disconnect()
  })

  it("contains request errors and permits reconnect without crashing chat", async () => {
    vi.mocked(createBrowserSession)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({
        id: "qa",
        viewUrl: "/view",
        page: { url: "about:blank", title: "" },
      })
    render(() => (
      <Errored fallback={<div>Chat crashed</div>}>
        <BrowserSurface />
      </Errored>
    ))
    await screen.findByText("Couldn’t open the remote browser")
    expect(screen.queryByText("Chat crashed")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }))
    await waitFor(() =>
      expect(screen.getByTitle("Remote browser control")).toBeInTheDocument()
    )
    expect(screen.queryByText("Couldn’t open the remote browser")).toBeNull()
  })

  it("retains the loaded iframe if reconnect fails", async () => {
    vi.mocked(createBrowserSession)
      .mockResolvedValueOnce({
        id: "qa",
        viewUrl: "/view",
        page: { url: "about:blank", title: "" },
      })
      .mockRejectedValueOnce(new Error("unavailable"))
    render(() => <BrowserSurface />)
    const iframe = await screen.findByTitle("Remote browser control")
    // Reconnect only exists where it is needed: the disconnected strip.
    disconnectLiveView()
    fireEvent.click(
      await screen.findByRole("button", { name: "Reconnect now" })
    )
    await screen.findByText("Couldn’t open the remote browser")
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
  })
})

describe("BrowserSurface chrome", () => {
  it("forwards a user-requested local paste without rendering its contents", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "https://example.com/login", title: "Login" },
    })
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: vi.fn().mockResolvedValue("private-password") },
    })
    vi.mocked(transferBrowserClipboard).mockResolvedValue({ text: "" })
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")

    fireEvent.click(
      screen.getByRole("button", {
        name: "Paste from clipboard into remote browser",
      })
    )

    await waitFor(() =>
      expect(transferBrowserClipboard).toHaveBeenCalledWith(
        "paste",
        "private-password"
      )
    )
    expect(document.body.textContent).not.toContain("private-password")
    await waitFor(() =>
      expect(feedback.success).toHaveBeenCalledWith(
        "Pasted into remote browser",
        {
          id: "remote-browser-clipboard",
          duration: 3000,
          retention: "transient",
        }
      )
    )
    expect(screen.queryByText("Pasted into remote browser")).toBeNull()
  })

  it("carries no chrome beyond the window controls", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "https://heyditto.ai", title: "Ditto" },
    })
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")

    expect(screen.queryByRole("button", { name: "Reconnect now" })).toBeNull()
    expect(
      screen.queryByText(/Sign-ins stay inside your isolated browser profile/)
    ).toBeNull()
    expect(
      screen.queryByText("Watch Ditto navigate, or take control at any time.")
    ).toBeNull()
    // A single page is not a choice, so the tab strip stays out of the way.
    expect(screen.queryByRole("tablist")).toBeNull()

    for (const control of [
      "Minimize live view",
      "Full screen",
      "Close live view",
    ]) {
      expect(screen.getByRole("button", { name: control })).toBeInTheDocument()
    }
  })

  it("names the held page once the window is collapsed", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "https://heyditto.ai", title: "Ditto" },
    })
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")
    expect(screen.queryByText("Ditto")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Minimize live view" }))
    flush()
    expect(screen.getByText("Ditto")).toBeInTheDocument()
    // Maximizing a collapsed window is meaningless, so that control is gone.
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull()
  })
})

describe("BrowserSurface clipboard drawer feedback", () => {
  const mount = async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "about:blank", title: "" },
    })
    const view = render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")
    return view
  }

  it("shows an empty-clipboard receipt without forwarding any text", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: vi.fn().mockResolvedValue("") },
    })
    await mount()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Paste from clipboard into remote browser",
      })
    )
    await waitFor(() =>
      expect(feedback.info).toHaveBeenCalledWith(
        "Clipboard is empty",
        expect.objectContaining({ retention: "transient", duration: 3000 })
      )
    )
    expect(transferBrowserClipboard).not.toHaveBeenCalled()
    expect(screen.queryByRole("status")).toBeNull()
  })

  it.each([
    ["selected text", "success", "Copied from remote browser", 3000],
    ["", "info", "No text selected", 6000],
  ] as const)(
    "routes copy outcome %s through the shared receipt",
    async (text, kind, message, duration) => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      })
      vi.mocked(transferBrowserClipboard).mockResolvedValue({ text })
      await mount()
      fireEvent.click(
        screen.getByRole("button", {
          name: "Copy selected remote browser text",
        })
      )
      await waitFor(() =>
        expect(feedback[kind]).toHaveBeenCalledWith(
          message,
          expect.objectContaining({
            id: "remote-browser-clipboard",
            retention: "transient",
            duration,
          })
        )
      )
      expect(writeText).toHaveBeenCalledTimes(text ? 1 : 0)
      expect(screen.queryByText(message)).toBeNull()
    }
  )

  it("keeps the copy permission failure message in the shared drawer", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {},
    })
    await mount()
    fireEvent.click(
      screen.getByRole("button", { name: "Copy selected remote browser text" })
    )
    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        "Couldn’t copy",
        expect.objectContaining({
          description: "Check clipboard permission.",
          duration: 6000,
        })
      )
    )
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("explains how to grant clipboard access when the read is refused", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: vi
          .fn()
          .mockRejectedValue(new DOMException("denied", "NotAllowedError")),
      },
    })
    await mount()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Paste from clipboard into remote browser",
      })
    )
    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        "Clipboard access needed",
        expect.objectContaining({
          description: expect.stringContaining("press Paste again"),
          duration: 6000,
        })
      )
    )
    expect(transferBrowserClipboard).not.toHaveBeenCalled()
  })

  it("asks for focus, not permission, when the window lost focus", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: vi
          .fn()
          .mockRejectedValue(
            new DOMException("Document is not focused.", "NotAllowedError")
          ),
      },
    })
    await mount()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Paste from clipboard into remote browser",
      })
    )
    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        "Couldn’t read your clipboard",
        expect.objectContaining({
          description: "Click in the Ditto window, then press Paste again.",
        })
      )
    )
    expect(feedback.error).not.toHaveBeenCalledWith(
      "Clipboard access needed",
      expect.anything()
    )
  })

  it("points Ditto Desktop users at the consent dialog in any session", async () => {
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron" },
    })
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: vi
          .fn()
          .mockRejectedValue(new DOMException("denied", "NotAllowedError")),
      },
    })
    try {
      // A cloud-browser session (not a remote computer desktop).
      await mount()
      fireEvent.click(
        screen.getByRole("button", {
          name: "Paste from clipboard into remote browser",
        })
      )
      await waitFor(() =>
        expect(feedback.error).toHaveBeenCalledWith(
          "Clipboard access needed",
          expect.objectContaining({
            description:
              "Choose Allow when Ditto asks to read your clipboard, then press Paste again.",
          })
        )
      )
    } finally {
      Reflect.deleteProperty(window, "dittoDesktop")
    }
  })

  it("does not blame permission when the clipboard API is missing", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {},
    })
    await mount()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Paste from clipboard into remote browser",
      })
    )
    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        "Clipboard isn’t available here",
        expect.anything()
      )
    )
    expect(feedback.error).not.toHaveBeenCalledWith(
      "Clipboard access needed",
      expect.anything()
    )
    expect(transferBrowserClipboard).not.toHaveBeenCalled()
  })

  it("asks for a focused remote field when delivery fails after a read", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: vi.fn().mockResolvedValue("hello") },
    })
    vi.mocked(transferBrowserClipboard).mockRejectedValue(new Error("no focus"))
    await mount()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Paste from clipboard into remote browser",
      })
    )
    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        "Couldn’t paste",
        expect.objectContaining({
          description: "Click a text field on the remote page, then try again.",
        })
      )
    )
  })

  it.each(["unmount", "account change"])(
    "does not publish a delayed outcome after %s",
    async (end) => {
      let resolve!: (text: string) => void
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          readText: vi.fn(
            () =>
              new Promise<string>((done) => {
                resolve = done
              })
          ),
        },
      })
      vi.mocked(transferBrowserClipboard).mockResolvedValue({ text: "" })
      const view = await mount()
      fireEvent.click(
        screen.getByRole("button", {
          name: "Paste from clipboard into remote browser",
        })
      )
      if (end === "unmount") view.unmount()
      else feedback.scope += 1
      resolve("")
      await Promise.resolve()
      await Promise.resolve()
      expect(feedback.info).not.toHaveBeenCalled()
      expect(feedback.success).not.toHaveBeenCalled()
      expect(feedback.error).not.toHaveBeenCalled()
    }
  )
})

describe("BrowserSurface computer desktop mode", () => {
  it("attaches to the requested computer desktop session and hands back with checkpoint", async () => {
    const desktopSession = {
      id: "ditto-c-testdesktop",
      viewUrl: "/api/v5/browser/sessions/ditto-c-testdesktop/view/?ticket=t1",
      mode: "desktop" as const,
      page: { title: "Telegram Web", url: "https://web.telegram.org/k/" },
    }
    requestedSessionState.current = desktopSession
    vi.mocked(createBrowserSession).mockResolvedValueOnce(desktopSession)

    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote computer desktop")

    expect(createBrowserSession).toHaveBeenCalledWith({
      computerSessionId: "ditto-c-testdesktop",
    })
    fireEvent.click(
      screen.getByRole("button", {
        name: "Save session and hand control back to Ditto",
      })
    )
    await waitFor(() =>
      expect(suspendBrowserSession).toHaveBeenCalledWith({
        computerSessionId: "ditto-c-testdesktop",
      })
    )
    expect(closeBrowser).toHaveBeenCalled()
  })

  it("reports a checkpoint failure before closing on hand-back", async () => {
    const desktopSession = {
      id: "ditto-c-failcheckpoint",
      viewUrl:
        "/api/v5/browser/sessions/ditto-c-failcheckpoint/view/?ticket=t2",
      mode: "desktop" as const,
      page: { title: "Example", url: "https://example.com" },
    }
    requestedSessionState.current = desktopSession
    vi.mocked(createBrowserSession).mockResolvedValueOnce(desktopSession)
    vi.mocked(suspendBrowserSession).mockRejectedValueOnce(
      new Error("checkpoint timeout")
    )

    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote computer desktop")

    fireEvent.click(
      screen.getByRole("button", {
        name: "Save session and hand control back to Ditto",
      })
    )
    await waitFor(() =>
      expect(feedback.error).toHaveBeenCalledWith(
        "Couldn’t save browser session",
        expect.objectContaining({
          description:
            "Control returned to Ditto, but recent page state may not have been saved.",
        })
      )
    )
    expect(closeBrowser).toHaveBeenCalled()
  })

  it("does not provision a new session when browserOpen is false", async () => {
    browserOpenState.current = false
    render(() => <BrowserSurface />)
    flush()
    await Promise.resolve()
    expect(createBrowserSession).not.toHaveBeenCalled()
  })

  it("ignores spoofed ditto-desktop-disconnected messages from untrusted frames or origins", async () => {
    const desktopSession = {
      id: "ditto-c-origincheck",
      viewUrl: "/api/v5/browser/sessions/ditto-c-origincheck/view/?ticket=t3",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.current = desktopSession
    vi.mocked(createBrowserSession).mockResolvedValueOnce(desktopSession)

    render(() => <BrowserSurface />)
    const iframe = (await screen.findByTitle(
      "Remote computer desktop"
    )) as HTMLIFrameElement

    // Wrong source / wrong origin must not mark disconnected for either event.
    for (const data of [
      "ditto-desktop-disconnected",
      "browserbase-disconnected",
    ]) {
      fireEvent(
        window,
        new MessageEvent("message", {
          data,
          origin: "https://evil.example",
          source: window,
        })
      )
    }
    expect(screen.queryByRole("button", { name: "Reconnect now" })).toBeNull()

    // Exact iframe source + expected origin marks disconnected.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: "ditto-desktop-disconnected",
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await screen.findByRole("button", { name: "Reconnect now" })
  })

  it("renders a freshly auto-opened desktop stream immediately without refetching, and refetches on reconnect", async () => {
    const desktopSession = {
      id: "ditto-c-freshstream",
      viewUrl: "/api/v5/browser/sessions/ditto-c-freshstream/view/?ticket=t0",
      mode: "desktop" as const,
      page: { title: "X Login", url: "https://x.com/i/flow/login" },
    }
    const reconnectedSession = {
      ...desktopSession,
      viewUrl: "/api/v5/browser/sessions/ditto-c-freshstream/view/?ticket=t1",
    }
    requestedSessionState.current = desktopSession
    requestedSessionState.fresh = true
    vi.mocked(createBrowserSession).mockResolvedValueOnce(reconnectedSession)

    render(() => <BrowserSurface />)
    const iframe = (await screen.findByTitle(
      "Remote computer desktop"
    )) as HTMLIFrameElement
    expect(iframe.getAttribute("src")).toBe(desktopSession.viewUrl)
    expect(createBrowserSession).not.toHaveBeenCalled()
    expect(screen.getByText("Live computer")).toBeInTheDocument()

    // Disconnecting and clicking Reconnect must mint a fresh ticket via POST.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: "ditto-desktop-disconnected",
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    fireEvent.click(
      await screen.findByRole("button", { name: "Reconnect now" })
    )
    await waitFor(() =>
      expect(createBrowserSession).toHaveBeenCalledWith({
        computerSessionId: "ditto-c-freshstream",
      })
    )
  })

  it("does not reload desktop stream on initial tab poll and preserves binding on tab-switch retry", async () => {
    vi.useFakeTimers()
    try {
      const desktopSession = {
        id: "ditto-c-tabretry",
        viewUrl: "/api/v5/browser/sessions/ditto-c-tabretry/view/?ticket=t4",
        mode: "desktop" as const,
        page: { title: "Desktop", url: "https://example.com" },
      }
      requestedSessionState.current = desktopSession
      vi.mocked(createBrowserSession).mockResolvedValue(desktopSession)
      vi.mocked(listBrowserTabs).mockResolvedValueOnce([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
      ])
      vi.mocked(listBrowserTabs).mockResolvedValue([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
        { id: "1", url: "https://x.com", title: "Tab 2", active: false },
      ])
      vi.mocked(activateBrowserTab).mockRejectedValueOnce(
        new Error("transient tab error")
      )

      render(() => <BrowserSurface />)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      expect(screen.getByTitle("Remote computer desktop")).toBeInTheDocument()

      await vi.advanceTimersByTimeAsync(3_100)
      await Promise.resolve()
      await Promise.resolve()
      flush()

      // Initial baseline poll on desktop mode must NOT call activateBrowserTab.
      expect(activateBrowserTab).not.toHaveBeenCalled()

      // A popup opening follows the new tab; its activation error shows Try again.
      await vi.advanceTimersByTimeAsync(3_000)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      expect(activateBrowserTab).toHaveBeenCalledWith("1", {
        computerSessionId: "ditto-c-tabretry",
      })

      const retryBtn = screen.getByRole("button", { name: "Try again now" })
      fireEvent.click(retryBtn)
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(createBrowserSession).toHaveBeenLastCalledWith({
        computerSessionId: "ditto-c-tabretry",
      })
      expect(clearRequestedBrowserSession).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // Our tab strip only renders for a page-only session (on a desktop the
  // stream's Chrome window has its own), so tab clicks are tested there.
  it("redraws the tabs instead of erroring when the clicked tab had closed", async () => {
    vi.useFakeTimers()
    try {
      const browserSession = {
        id: "bb-tabclosed",
        viewUrl: "/api/v5/browser/sessions/bb-tabclosed/view/?ticket=t5",
        mode: "browser" as const,
        page: { title: "X", url: "https://x.com" },
      }
      requestedSessionState.current = browserSession
      vi.mocked(createBrowserSession).mockResolvedValue(browserSession)
      vi.mocked(listBrowserTabs).mockResolvedValue([
        { id: "0", url: "https://x.com", title: "X", active: true },
        {
          id: "1",
          url: "https://accounts.google.com",
          title: "Sign in",
          active: false,
        },
      ])
      // The first poll selects the active page; then the popup closes before
      // the click, and the backend sends what is left.
      vi.mocked(activateBrowserTab)
        .mockResolvedValueOnce(browserSession)
        .mockRejectedValueOnce(
          new DittoBackendError({
            status: 409,
            message: "That tab was closed.",
            code: "browser_tab_closed",
            params: {
              tabs: [
                { id: "0", url: "https://x.com", title: "X", active: true },
              ],
            },
          })
        )

      render(() => <BrowserSurface />)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      await vi.advanceTimersByTimeAsync(3_100)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      expect(activateBrowserTab).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByRole("tab", { name: "Sign in" }))
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(activateBrowserTab).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole("tab", { name: "Sign in" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Try again now" })).toBeNull()
      expect(screen.getByTitle("Remote browser control")).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it("sends one tab switch for two clicks in the same tick", async () => {
    vi.useFakeTimers()
    try {
      const browserSession = {
        id: "bb-tabdouble",
        viewUrl: "/api/v5/browser/sessions/bb-tabdouble/view/?ticket=t6",
        mode: "browser" as const,
        page: { title: "Desktop", url: "https://example.com" },
      }
      requestedSessionState.current = browserSession
      vi.mocked(createBrowserSession).mockResolvedValue(browserSession)
      vi.mocked(listBrowserTabs).mockResolvedValue([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
        { id: "1", url: "https://x.com", title: "Tab 2", active: false },
      ])
      let finish: (value: typeof browserSession) => void = () => {}
      vi.mocked(activateBrowserTab)
        .mockResolvedValueOnce(browserSession)
        .mockImplementationOnce(
          () => new Promise((resolve) => (finish = resolve))
        )

      render(() => <BrowserSurface />)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      await vi.advanceTimersByTimeAsync(3_100)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      expect(activateBrowserTab).toHaveBeenCalledTimes(1)

      const tab = screen.getByRole("tab", { name: "Tab 2" })
      fireEvent.click(tab)
      fireEvent.click(tab)
      expect(activateBrowserTab).toHaveBeenCalledTimes(2)

      finish(browserSession)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      expect(screen.queryByRole("button", { name: "Try again now" })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("leaves tabs to Chrome's own strip on a desktop session", async () => {
    vi.useFakeTimers()
    try {
      const desktopSession = {
        id: "ditto-c-tabs",
        viewUrl: "/api/v5/browser/sessions/ditto-c-tabs/view/?ticket=t6",
        mode: "desktop" as const,
        page: { title: "Desktop", url: "https://example.com" },
      }
      requestedSessionState.current = desktopSession
      vi.mocked(createBrowserSession).mockResolvedValue(desktopSession)
      vi.mocked(listBrowserTabs).mockResolvedValue([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
        { id: "1", url: "https://x.com", title: "Tab 2", active: false },
      ])

      render(() => <BrowserSurface />)
      await vi.advanceTimersByTimeAsync(3_100)
      await Promise.resolve()
      flush()

      expect(listBrowserTabs).toHaveBeenCalled()
      expect(screen.queryByRole("tablist")).toBeNull()
      expect(screen.queryByRole("tab")).toBeNull()
      expect(screen.getByText("Live computer")).toBeInTheDocument()
      // The stream's Chrome window names the page; a second title could lag it.
      expect(screen.queryByText("Tab 1")).toBeNull()

      // Collapsed, the strip names no page either, only who is driving.
      fireEvent.click(
        screen.getByRole("button", { name: "Minimize live view" })
      )
      flush()
      expect(screen.getByText("You have control")).toBeInTheDocument()
      expect(screen.queryByText(/Tab 1/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps its own tab strip for a page-only browser session", async () => {
    vi.useFakeTimers()
    try {
      const browserSession = {
        id: "bb-tabs",
        viewUrl: "/api/v5/browser/sessions/bb-tabs/view/?ticket=t7",
        mode: "browser" as const,
        page: { title: "Example", url: "https://example.com" },
      }
      requestedSessionState.current = browserSession
      vi.mocked(createBrowserSession).mockResolvedValue(browserSession)
      vi.mocked(activateBrowserTab).mockResolvedValue(browserSession)
      vi.mocked(listBrowserTabs).mockResolvedValue([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
        { id: "1", url: "https://x.com", title: "Tab 2", active: false },
      ])

      render(() => <BrowserSurface />)
      await vi.advanceTimersByTimeAsync(3_100)
      await Promise.resolve()
      flush()

      expect(screen.getByRole("tablist")).toBeInTheDocument()
      expect(screen.getAllByRole("tab")).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows Via Desktop badge when routing through Ditto Desktop and Cloud egress badge on fallback", async () => {
    const desktopEgressSession = {
      id: "ditto-c-egress",
      viewUrl: "/api/v5/browser/sessions/ditto-c-egress/view/?ticket=t5",
      mode: "desktop" as const,
      egress: {
        mode: "desktop" as const,
        timezone: "America/New_York",
        locale: "en-US",
      },
      page: { title: "X", url: "https://x.com" },
    }
    requestedSessionState.current = desktopEgressSession
    requestedSessionState.fresh = true
    vi.mocked(createBrowserSession).mockResolvedValue(desktopEgressSession)

    const view = render(() => <BrowserSurface />)
    const badge = await screen.findByTestId("browser-egress-badge")
    expect(badge.textContent).toBe("Via Desktop")
    view.unmount()

    const fallbackSession = {
      ...desktopEgressSession,
      id: "ditto-c-egress-fb",
      egress: {
        mode: "cloud" as const,
        fallback: true,
        reason: "desktop_disconnected",
      },
    }
    requestedSessionState.current = fallbackSession
    requestedSessionState.fresh = true
    vi.mocked(createBrowserSession).mockResolvedValue(fallbackSession)

    render(() => <BrowserSurface />)
    const fbBadge = await screen.findByTestId("browser-egress-badge")
    expect(fbBadge.textContent).toBe("Cloud egress")
  })

  it("opens Vault settings from a cloud desktop without handing back", async () => {
    const desktopEgressSession = {
      id: "ditto-c-vault",
      viewUrl: "/api/v5/browser/sessions/ditto-c-vault/view/?ticket=test",
      mode: "desktop" as const,
      page: { title: "Example", url: "https://example.com" },
    }
    requestedSessionState.current = desktopEgressSession
    requestedSessionState.fresh = true
    vi.mocked(createBrowserSession).mockResolvedValue(desktopEgressSession)
    render(() => <BrowserSurface />)
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Ditto Vault" })
    )
    expect(openVault).toHaveBeenCalledWith("secrets")
    expect(browserMinimizedState.current).toBe(true)
    expect(suspendBrowserSession).not.toHaveBeenCalled()
  })

  it("closes the window at once and saves in the background when handing control back to Ditto", async () => {
    vi.useFakeTimers()
    try {
      let resolveSuspend!: () => void
      vi.mocked(suspendBrowserSession).mockImplementationOnce(
        () =>
          new Promise<undefined>((resolve) => {
            resolveSuspend = () => resolve(undefined)
          })
      )
      const desktopSession = {
        id: "ditto-c-handback",
        viewUrl: "/api/v5/browser/sessions/ditto-c-handback/view/?ticket=t6",
        mode: "desktop" as const,
        page: { title: "Wikipedia", url: "https://en.wikipedia.org" },
      }
      requestedSessionState.current = desktopSession
      requestedSessionState.fresh = true

      render(() => <BrowserSurface />)
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(
        screen.getByRole("button", { name: "Open Ditto Vault" })
      ).toBeTruthy()
      const handBackBtn = screen.getByRole("button", {
        name: "Save session and hand control back to Ditto",
      }) as HTMLButtonElement
      expect(handBackBtn.textContent).toContain("Hand back")
      expect(handBackBtn.disabled).toBe(false)

      fireEvent.click(handBackBtn)
      flush()

      // The window leaves the chat box on the click, not when the save ends.
      expect(closeBrowser).toHaveBeenCalledTimes(1)
      expect(handBackBtn.disabled).toBe(true)
      expect(handBackBtn.getAttribute("aria-busy")).toBe("true")
      expect(handBackBtn.textContent).toContain("Saving…")
      expect(suspendBrowserSession).toHaveBeenCalledWith({
        computerSessionId: "ditto-c-handback",
      })

      // Tab polling must pause while handing back so it does not compete on the sandbox.
      await vi.advanceTimersByTimeAsync(6_500)
      expect(listBrowserTabs).not.toHaveBeenCalled()

      cleanup() // Closing the window unmounts the surface before the save resolves.
      resolveSuspend()
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(closeBrowser).toHaveBeenCalledTimes(1)
      expect(feedback.success).toHaveBeenCalledWith(
        "Session saved — Ditto can continue",
        expect.anything()
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows Ditto recovery status and clears disconnect banner on structured desktop state messages", async () => {
    const desktopSession = {
      id: "ditto-c-recovering",
      viewUrl: "/api/v5/browser/sessions/ditto-c-recovering/view/?ticket=t7",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.current = desktopSession
    vi.mocked(createBrowserSession).mockResolvedValueOnce(desktopSession)
    // Real time still passes; the tab poll can also be stepped on demand.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    render(() => <BrowserSurface />)
    const iframe = (await screen.findByTitle(
      "Remote computer desktop"
    )) as HTMLIFrameElement

    // Spoofed origin must be ignored for structured state messages too.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "recovering" },
        origin: "https://evil.example",
        source: iframe.contentWindow,
      })
    )
    expect(screen.queryByText(/Switching to a healthy computer/)).toBeNull()

    // Trusted reconnecting state shows Ditto reconnecting banner and amber dot.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "reconnecting" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await screen.findByText(/Reconnecting to live computer/)

    // Trusted recovering state shows clean Ditto status banner.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "recovering" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await screen.findByText(/Switching to a healthy computer/)

    // Trusted connected state clears recovering & disconnected banners.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "connected" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await waitFor(() =>
      expect(screen.queryByText(/Switching to a healthy computer/)).toBeNull()
    )

    // Trusted disconnected state shows Ditto reconnect banner.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "disconnected" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await screen.findByRole("button", { name: "Reconnect now" })

    // Connecting after a disconnect keeps the reconnecting banner visible until connected.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "connecting" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await screen.findByText(/Reconnecting to live computer/)

    // A successful tab switch after disconnect (here, following a popup the
    // page opened) clears the red status dot.
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "disconnected" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await screen.findByRole("button", { name: "Reconnect now" })
    expect(document.querySelector(".bg-destructive")).not.toBeNull()
    vi.mocked(listBrowserTabs)
      .mockResolvedValueOnce([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
      ])
      .mockResolvedValueOnce([
        { id: "0", url: "https://example.com", title: "Tab 1", active: true },
        { id: "1", url: "https://x.com", title: "Tab 2", active: false },
      ])
    vi.mocked(activateBrowserTab).mockResolvedValueOnce(desktopSession)
    // Two tab polls: the first records the baseline, the second sees the popup.
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.advanceTimersByTimeAsync(3_000)
    await waitFor(() =>
      expect(activateBrowserTab).toHaveBeenCalledWith("1", {
        computerSessionId: desktopSession.id,
      })
    )
    await waitFor(() =>
      expect(document.querySelector(".bg-destructive")).toBeNull()
    )
  })

  it("opens minimized as a strip that names the computer, with the view as its thumbnail", async () => {
    requestedSessionState.current = {
      id: "ditto-c-mobile-min",
      viewUrl: "/api/v5/browser/sessions/ditto-c-mobile-min/view/?ticket=t8",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.fresh = true
    setUserControlSig(false)
    setMinimizedSig(true)

    render(() => <BrowserSurface />)
    const strip = await screen.findByTestId("computer-strip")
    const section = screen.getByLabelText("Remote browser")
    expect(section.dataset.computerView).toBe("minimized")
    expect(screen.getByText("Live computer")).toBeInTheDocument()
    expect(strip).toHaveAttribute("data-tone", "idle")
    const panel = document.getElementById("remote-browser-panel") as HTMLElement
    expect(panel.style.width).toBe("77px")

    setStreamingSig(true)
    flush()
    expect(screen.getByText("Ditto is working")).toBeInTheDocument()
    expect(strip).toHaveAttribute("data-tone", "working")

    // Opening is one labelled button; minimizing is not offered twice.
    expect(
      screen.queryByRole("button", { name: "Minimize live view" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Open live view/ }))
    flush()
    expect(screen.queryByTestId("computer-strip")).toBeNull()
    expect(document.getElementById("remote-browser-panel")).toBe(panel)
  })

  it("keeps clicks out of Ditto's work until the person takes control", async () => {
    requestedSessionState.current = {
      id: "ditto-c-watch",
      viewUrl: "/view/?ticket=t9",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.fresh = true
    setUserControlSig(false)
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote computer desktop")

    expect(screen.getByText("Watching live")).toBeInTheDocument()
    expect(screen.getByTestId("live-view-watch-shield")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Ditto Vault" })
    ).toBeNull()
    expect(screen.queryByText("Paste")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Take control" }))
    flush()
    expect(screen.getByText("You have control")).toBeInTheDocument()
    expect(screen.queryByTestId("live-view-watch-shield")).toBeNull()
    expect(screen.getByText("Paste")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Ditto Vault" })
    ).toBeInTheDocument()
  })

  it("hands a page view back by returning to watching, since it has no session to save", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "https://example.com", title: "Example" },
    })
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")
    fireEvent.click(
      screen.getByRole("button", { name: "Hand control back to Ditto" })
    )
    flush()
    expect(screen.getByText("Watching live")).toBeInTheDocument()
    expect(suspendBrowserSession).not.toHaveBeenCalled()
  })

  it("stops tab polling after 404 until reconnect, keeps polling on 502, and pauses while hidden", async () => {
    const desktopSession = {
      id: "ditto-c-tabs-stop",
      viewUrl: "/api/v5/browser/sessions/ditto-c-tabs-stop/view/?ticket=t9",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    let visibility: DocumentVisibilityState = "visible"
    const visibilitySpy = vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility)
    requestedSessionState.current = desktopSession
    requestedSessionState.fresh = true
    vi.mocked(createBrowserSession).mockResolvedValue(desktopSession)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => {
      visibilitySpy.mockRestore()
      vi.useRealTimers()
    })

    render(() => <BrowserSurface />)
    const iframe = (await screen.findByTitle(
      "Remote computer desktop"
    )) as HTMLIFrameElement

    // Hidden tabs must not poll remote tabs.
    visibility = "hidden"
    await vi.advanceTimersByTimeAsync(6_500)
    expect(listBrowserTabs).not.toHaveBeenCalled()

    // Visible again: transient 502 must not stop polling.
    visibility = "visible"
    vi.mocked(listBrowserTabs)
      .mockRejectedValueOnce(new DittoHTTPError(502, "bad gateway"))
      .mockRejectedValueOnce(new DittoHTTPError(404, "no active sandbox"))
    await vi.advanceTimersByTimeAsync(3_100)
    expect(listBrowserTabs).toHaveBeenCalledTimes(1)

    // Second tick hits 404 (ErrNoSandbox), stopping further polls for this session.
    await vi.advanceTimersByTimeAsync(3_100)
    expect(listBrowserTabs).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(9_500)
    expect(listBrowserTabs).toHaveBeenCalledTimes(2)

    // The automatic reconnect starts a fresh session request and resumes tab
    // polling, with no click.
    vi.mocked(listBrowserTabs).mockResolvedValue([
      { id: "0", url: "https://example.com", title: "Tab 1", active: true },
    ])
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "ditto-desktop-state", state: "disconnected" },
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    await vi.advanceTimersByTimeAsync(1_300)
    await waitFor(() => expect(createBrowserSession).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(3_100)
    expect(listBrowserTabs).toHaveBeenCalledTimes(3)
  })

  it("renders the computer picker in the desktop header only when local_computers is enabled", async () => {
    const desktopSession = {
      id: "ditto-c-picker-flag",
      viewUrl: "/api/v5/browser/sessions/ditto-c-picker-flag/view/?ticket=t1",
      mode: "desktop" as const,
      page: { title: "Desktop", url: "https://example.com" },
    }
    requestedSessionState.current = desktopSession
    requestedSessionState.fresh = true

    localComputersFlagState.enabled = false
    const first = render(() => <BrowserSurface />)
    flush()
    expect(screen.getByText("Live computer")).toBeVisible()
    expect(screen.queryByTestId("browser-computer-picker")).toBeNull()
    first.unmount()

    localComputersFlagState.enabled = true
    requestedSessionState.current = desktopSession
    requestedSessionState.fresh = true
    render(() => <BrowserSurface />)
    flush()
    expect(screen.getByTestId("browser-computer-picker")).toBeVisible()
  })

  it("keeps an already-requested local computer live view mounted when local_computers turns off and names its region", () => {
    setLocalComputersFlagSig(true)
    setRequestedLocalComputerSig({
      computerId: "host:11111111-1111-4111-8111-111111111111",
      computerName: "MacBook Pro",
    })
    flush()

    render(() => <BrowserSurface />)
    flush()

    const region = screen.getByRole("region", { name: "MacBook Pro live view" })
    expect(region).toBeVisible()
    expect(region.id).toBe("local-computer-panel")
    const stub = screen.getByTestId("local-computer-live-view-stub")
    expect(stub.getAttribute("data-computer-id")).toBe(
      "host:11111111-1111-4111-8111-111111111111"
    )
    expect(createBrowserSession).not.toHaveBeenCalled()

    // Turning the feature flag off mid-session must keep the active local view
    // mounted instead of unmounting it into an empty window.
    setLocalComputersFlagSig(false)
    flush()

    expect(screen.getByRole("region", { name: "MacBook Pro live view" })).toBe(
      region
    )
    expect(screen.getByTestId("local-computer-live-view-stub")).toBe(stub)
    expect(screen.queryByTestId("browser-computer-picker")).toBeNull()
    expect(createBrowserSession).not.toHaveBeenCalled()
  })

  it("uses Local Mac fallback in the local-computer region label when computerName is absent", () => {
    setLocalComputersFlagSig(true)
    setRequestedLocalComputerSig({
      computerId: "host:22222222-2222-4222-8222-222222222222",
    })
    flush()

    render(() => <BrowserSurface />)
    flush()

    expect(
      screen.getByRole("region", { name: "Local Mac live view" })
    ).toBeVisible()
  })
})

describe("BrowserSurface live view auto-recovery", () => {
  const desktop = (ticket: string) => ({
    id: "ditto-c-autorecover",
    viewUrl: `/api/v5/browser/sessions/ditto-c-autorecover/view/?ticket=${ticket}`,
    mode: "desktop" as const,
    page: { title: "Desktop", url: "https://example.com" },
  })
  const settle = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve()
    flush()
  }
  const postState = (data: unknown) => {
    const iframe = screen.getByTitle(
      "Remote computer desktop"
    ) as HTMLIFrameElement
    fireEvent(
      window,
      new MessageEvent("message", {
        data,
        origin: window.location.origin,
        source: iframe.contentWindow,
      })
    )
    flush()
  }
  const setVisibility = (state: "hidden" | "visible") => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    })
    fireEvent(document, new Event("visibilitychange"))
    flush()
  }
  const setOnline = (online: boolean) => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => online,
    })
    fireEvent(window, new Event(online ? "online" : "offline"))
    flush()
  }
  const startDesktop = async () => {
    requestedSessionState.current = { ...desktop("t0"), viewUrl: "" }
    vi.mocked(createBrowserSession)
      .mockResolvedValueOnce(desktop("t1"))
      .mockResolvedValue(desktop("t2"))
    render(() => <BrowserSurface />)
    await settle()
    expect(screen.getByTitle("Remote computer desktop")).toBeInTheDocument()
    postState({ type: "ditto-desktop-state", state: "connected" })
    expect(createBrowserSession).toHaveBeenCalledTimes(1)
  }

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    })
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => true,
    })
  })

  it("backs off exponentially with jitter and caps the wait", () => {
    expect(liveViewReconnectDelay(0, () => 0.5)).toBe(1_000)
    expect(liveViewReconnectDelay(1, () => 0.5)).toBe(2_000)
    expect(liveViewReconnectDelay(3, () => 0.5)).toBe(8_000)
    expect(liveViewReconnectDelay(20, () => 0.5)).toBe(30_000)
    expect(liveViewReconnectDelay(0, () => 0)).toBe(800)
    expect(liveViewReconnectDelay(20, () => 1)).toBe(36_000)
  })

  it("labels a recycled blank tab without replaying the old page", async () => {
    vi.useFakeTimers()
    vi.mocked(listBrowserTabs).mockResolvedValueOnce([
      { id: "blank", title: "", url: "about:blank", active: true },
    ])
    await startDesktop()
    await vi.advanceTimersByTimeAsync(3_000)
    await settle()
    expect(screen.getByText("Blank tab")).toBeInTheDocument()
    expect(activateBrowserTab).not.toHaveBeenCalled()
  })

  it("reconnects a dropped desktop stream by itself, then backs off", async () => {
    vi.useFakeTimers()
    await startDesktop()

    postState({ type: "ditto-desktop-state", state: "disconnected" })
    expect(screen.getByText(/Reconnecting automatically/)).toBeInTheDocument()
    expect(createBrowserSession).toHaveBeenCalledTimes(1)

    // First retry lands within the jittered first step, no click needed.
    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
    expect(createBrowserSession).toHaveBeenLastCalledWith({
      computerSessionId: "ditto-c-autorecover",
    })
    expect(
      screen.getByTitle("Remote computer desktop").getAttribute("src")
    ).toContain("t2")

    // Still down: the next wait is longer (≥1.6s), not another 1s.
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_300)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(3)

    // A successful connect resets the backoff.
    postState({ type: "ditto-desktop-state", state: "connected" })
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(4)
  })

  it("shows the desktop starting up while a dropped view is re-minted", async () => {
    vi.useFakeTimers()
    await startDesktop()
    let resolve!: (
      session: Awaited<ReturnType<typeof createBrowserSession>>
    ) => void
    vi.mocked(createBrowserSession).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(screen.getByText(/Starting up the desktop/)).toBeInTheDocument()
    expect(screen.queryByText(/Reconnecting automatically/)).toBeNull()
    resolve(desktop("t3"))
    await settle()
    expect(screen.queryByText(/Starting up the desktop/)).toBeNull()
  })

  it("still says the desktop is starting when a later tool call asked for a page-only session", async () => {
    vi.useFakeTimers()
    await startDesktop()
    // The desktop stays on screen while the requested session is swapped.
    requestedSessionState.current = {
      id: "page-only",
      viewUrl: "",
      mode: "browser",
      page: { title: "", url: "about:blank" },
    }
    vi.mocked(createBrowserSession).mockReturnValueOnce(new Promise(() => {}))
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(screen.getByText(/Starting up the desktop/)).toBeInTheDocument()
  })

  it("waits while the page is hidden and reconnects as soon as it is visible", async () => {
    vi.useFakeTimers()
    await startDesktop()
    setVisibility("hidden")
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    // Nobody is watching: do not wake the computer.
    expect(createBrowserSession).toHaveBeenCalledTimes(1)

    setVisibility("visible")
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
  })

  it("waits while offline and reconnects the moment the network returns", async () => {
    vi.useFakeTimers()
    await startDesktop()
    setOnline(false)
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    expect(screen.getByText(/You’re offline/)).toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(1)

    setOnline(true)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
  })

  it("coming back online in a hidden tab waits until the tab is visible", async () => {
    vi.useFakeTimers()
    await startDesktop()
    setOnline(false)
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    setVisibility("hidden")
    setOnline(true)
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(1)

    setVisibility("visible")
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
  })

  it("becoming visible while offline waits for the network", async () => {
    vi.useFakeTimers()
    await startDesktop()
    setVisibility("hidden")
    setOnline(false)
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    setVisibility("visible")
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/You’re offline/)).toBeInTheDocument()

    setOnline(true)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
  })

  it("does not reconnect a minimized window until it is restored", async () => {
    vi.useFakeTimers()
    await startDesktop()
    fireEvent.click(screen.getByRole("button", { name: "Minimize live view" }))
    flush()
    postState({ type: "ditto-desktop-state", state: "disconnected" })
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: /^Open live view/ }))
    flush()
    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
  })

  it("pauses after six failed retries and still allows a manual attempt", async () => {
    vi.useFakeTimers()
    requestedSessionState.current = { ...desktop("t0"), viewUrl: "" }
    vi.mocked(createBrowserSession).mockRejectedValue(
      new TypeError("Failed to fetch")
    )
    render(() => <BrowserSurface />)
    await settle()
    // Fast recovery attempts must use the same budget as the timer.
    setVisibility("hidden")
    setVisibility("visible")
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(37_000)
      await settle()
    }
    expect(createBrowserSession).toHaveBeenCalledTimes(7)
    setVisibility("hidden")
    setVisibility("visible")
    setOnline(false)
    setOnline(true)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(7)
    expect(screen.getByText(/Automatic retries paused/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }))
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(8)
  })

  it("keeps retrying a failed desktop request instead of stopping at an error", async () => {
    vi.useFakeTimers()
    requestedSessionState.current = { ...desktop("t0"), viewUrl: "" }
    vi.mocked(createBrowserSession)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(desktop("t1"))
    render(() => <BrowserSurface />)
    await settle()
    expect(
      screen.getByText("Couldn’t open the remote computer")
    ).toBeInTheDocument()
    expect(screen.getByText(/Retrying automatically/)).toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(1_250)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2_500)
    await settle()
    expect(createBrowserSession).toHaveBeenCalledTimes(3)
    expect(screen.getByTitle("Remote computer desktop")).toBeInTheDocument()
    // Automatic retries keep the computer the user opened.
    expect(clearRequestedBrowserSession).not.toHaveBeenCalled()
    for (const call of vi.mocked(createBrowserSession).mock.calls) {
      expect(call[0]).toEqual({ computerSessionId: "ditto-c-autorecover" })
    }
  })
})

describe("BrowserSurface stays clear of the composer", () => {
  const addComposer = (rect: {
    top: number
    height: number
    width?: number
  }) => {
    const el = document.createElement("div")
    el.className = "composer-form-body"
    el.getBoundingClientRect = () =>
      ({
        top: rect.top,
        bottom: rect.top + rect.height,
        left: 0,
        right: rect.width ?? 600,
        width: rect.width ?? 600,
        height: rect.height,
        x: 0,
        y: rect.top,
        toJSON: () => ({}),
      }) as DOMRect
    document.body.appendChild(el)
    onTestFinished(() => el.remove())
    return el
  }
  const setViewport = (width: number, height: number) => {
    const w = window.innerWidth
    const h = window.innerHeight
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height,
    })
    onTestFinished(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: w,
      })
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: h,
      })
    })
  }

  it("measures the visible composer lowest on the page", () => {
    setViewport(1024, 768)
    addComposer({ top: 60, height: 100 })
    expect(measureComposerTop()).toBeUndefined()
    addComposer({ top: 300, height: 467 })
    addComposer({ top: 668, height: 88 })
    addComposer({ top: 500, height: 0 }) // hidden behind another surface
    expect(measureComposerTop()).toBe(668)
  })

  const addStage = (rect: { left: number; width: number; height: number }) => {
    const el = document.createElement("div")
    el.className = "shell-stage"
    el.getBoundingClientRect = () =>
      new DOMRect(rect.left, 0, rect.width, rect.height)
    document.body.appendChild(el)
    onTestFinished(() => el.remove())
  }
  const openDesktop = async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "ditto-c-composer",
      viewUrl: "/view?ticket=t1",
      mode: "desktop",
      page: { url: "about:blank", title: "" },
    })
    const view = render(() => <BrowserSurface />)
    await screen.findByTitle("Remote computer desktop")
    return { view, section: screen.getByLabelText("Remote browser") }
  }

  it("docks beside the chat when there is room, and gives the room back", async () => {
    setViewport(1440, 900)
    addStage({ left: 320, width: 1120, height: 900 })
    const { view, section } = await openDesktop()
    expect(section.dataset.computerView).toBe("side")
    await waitFor(() =>
      expect(computerDock()).toEqual({ side: "right", size: 627 })
    )

    fireEvent.click(screen.getByRole("button", { name: "Minimize live view" }))
    flush()
    expect(computerDock()).toBeUndefined()
    fireEvent.click(screen.getByRole("button", { name: /^Open live view/ }))
    flush()
    expect(computerDock()).toBeDefined()
    view.unmount()
    flush()
    expect(computerDock()).toBeUndefined()
  })

  it("stacks above the chat on a narrow stage and fills a phone", async () => {
    setViewport(1024, 768)
    addStage({ left: 320, width: 704, height: 768 })
    const { section } = await openDesktop()
    expect(section.dataset.computerView).toBe("top")
    await waitFor(() => expect(computerDock()?.side).toBe("top"))
    cleanup()
    document.querySelector(".shell-stage")?.remove()

    setViewport(390, 844)
    const phone = await openDesktop()
    expect(phone.section.dataset.computerView).toBe("full")
    expect(computerDock()).toBeUndefined()
    // It already fills the screen, so there is no full screen to offer.
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull()
  })

  it("rests the strip above the composer instead of covering it", async () => {
    setViewport(1024, 768)
    addComposer({ top: 668, height: 88 })
    const { section } = await openDesktop()
    fireEvent.click(screen.getByRole("button", { name: "Minimize live view" }))
    flush()
    // 768 - 668 + 8px gap: the strip's bottom edge sits above the chat box.
    expect(section.style.bottom).toBe("108px")
    expect(section.style.height).toBe("64px")
    expect(section.style.width).toBe("600px")
  })

  it("rests the strip in the corner when no composer is on screen", async () => {
    setViewport(1024, 768)
    const { section } = await openDesktop()
    fireEvent.click(screen.getByRole("button", { name: "Minimize live view" }))
    flush()
    expect(section.style.bottom).toBe("1.5rem")
  })
})

describe("BrowserSurface clipboard request context", () => {
  const mountClipboard = async (operation: "paste" | "copy") => {
    const session = {
      id: "clipboard-session",
      mode: "browser" as const,
      viewUrl: "/view",
      page: { title: "Tab 1", url: "https://example.com" },
    }
    requestedSessionState.current = session
    vi.mocked(createBrowserSession).mockResolvedValue(session)
    vi.mocked(activateBrowserTab).mockResolvedValue(session)
    vi.mocked(listBrowserTabs).mockResolvedValue([
      { id: "one", title: "Tab 1", url: "https://example.com", active: true },
      { id: "two", title: "Tab 2", url: "https://example.org", active: false },
    ])
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const readText = vi.fn(async () => {
      await pending
      return "owned local text"
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText, writeText },
    })
    vi.mocked(transferBrowserClipboard).mockImplementation(async (kind) => {
      if (kind === "copy") await pending
      return { text: kind === "copy" ? "owned remote text" : "" }
    })
    const view = render(() => <BrowserSurface />)
    await Promise.resolve()
    await Promise.resolve()
    flush()
    await vi.advanceTimersByTimeAsync(3_100)
    fireEvent.click(
      screen.getByRole("button", {
        name:
          operation === "paste"
            ? "Paste from clipboard into remote browser"
            : "Copy selected remote browser text",
      })
    )
    expect(
      operation === "paste" ? readText : transferBrowserClipboard
    ).toHaveBeenCalledTimes(1)
    return { ...view, session, release, writeText }
  }

  for (const operation of ["paste", "copy"] as const) {
    it.each(["completed", "pending", "away and back"] as const)(
      `ignores a delayed ${operation} after a %s tab switch`,
      async (change) => {
        vi.useFakeTimers()
        try {
          const { release, writeText, session } =
            await mountClipboard(operation)
          let finishSwitch!: () => void
          if (change === "pending") {
            vi.mocked(activateBrowserTab).mockImplementationOnce(
              () =>
                new Promise((resolve) => {
                  finishSwitch = () => resolve(session)
                })
            )
          }
          fireEvent.click(screen.getByRole("tab", { name: "Tab 2" }))
          await vi.advanceTimersByTimeAsync(0)
          if (change === "away and back") {
            fireEvent.click(screen.getByRole("tab", { name: "Tab 1" }))
            await vi.advanceTimersByTimeAsync(0)
          }
          release()
          await vi.advanceTimersByTimeAsync(0)
          expect(writeText).not.toHaveBeenCalled()
          if (operation === "paste")
            expect(transferBrowserClipboard).not.toHaveBeenCalled()
          expect(feedback.success).not.toHaveBeenCalled()
          expect(feedback.info).toHaveBeenCalledWith(
            `Remote browser changed. Try ${operation === "paste" ? "pasting" : "copying"} again.`,
            expect.anything()
          )
          finishSwitch?.()
          await vi.advanceTimersByTimeAsync(0)
        } finally {
          vi.useRealTimers()
        }
      }
    )

    it.each(["account change", "unmount"])(
      `ignores a delayed ${operation} after %s`,
      async (end) => {
        vi.useFakeTimers()
        try {
          const { release, writeText, unmount } =
            await mountClipboard(operation)
          if (end === "unmount") unmount()
          else feedback.scope += 1
          release()
          await vi.advanceTimersByTimeAsync(0)
          expect(writeText).not.toHaveBeenCalled()
          if (operation === "paste")
            expect(transferBrowserClipboard).not.toHaveBeenCalled()
          expect(feedback.info).not.toHaveBeenCalled()
          expect(feedback.success).not.toHaveBeenCalled()
          expect(feedback.error).not.toHaveBeenCalled()
        } finally {
          vi.useRealTimers()
        }
      }
    )
  }
})
