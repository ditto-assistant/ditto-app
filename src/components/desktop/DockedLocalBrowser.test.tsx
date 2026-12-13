import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  closeDockedBrowser,
  dockedBrowserOpen,
  openDockedBrowser,
} from "@/lib/dockedBrowserState"
import type { DesktopLocalBrowserDockStatus } from "@/types/desktop"
import DockedLocalBrowser from "./DockedLocalBrowser"

const mocks = vi.hoisted(() => ({
  localComputersEnabled: false,
  toastError: vi.fn(),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () =>
    flag === "local_computers" ? mocks.localComputersEnabled : false,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: vi.fn(),
  },
}))

function makeDockStatus(
  overrides: Partial<DesktopLocalBrowserDockStatus> = {}
): DesktopLocalBrowserDockStatus {
  return {
    dockEnabled: true,
    mode: "docked",
    docked: true,
    chromeWindowId: 11,
    contentRect: { x: 500, y: 84, width: 620, height: 700 },
    lastAppliedBounds: {
      left: 600,
      top: 164,
      width: 620,
      height: 700,
      windowState: "normal",
    },
    hostMinimized: false,
    hostFullScreen: false,
    hostFocused: true,
    displayId: 1,
    scaleFactor: 2,
    platform: "darwin",
    tabs: [
      {
        targetId: "tab-1",
        url: "https://example.com/",
        title: "Example",
        active: true,
      },
      {
        targetId: "tab-2",
        url: "https://github.com/ditto-assistant",
        title: "Ditto GitHub",
        active: false,
      },
    ],
    activeTargetId: "tab-1",
    canGoBack: true,
    canGoForward: false,
    userClosedAt: null,
    error: "",
    ...overrides,
  }
}

function installLocalBrowserMock(initialStatus = makeDockStatus()) {
  let dockListener: ((status: DesktopLocalBrowserDockStatus) => void) | null =
    null
  const dockOpen = vi.fn().mockResolvedValue({ ok: true, value: initialStatus })
  const dockUndock = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({ mode: "undocked", docked: false }),
  })
  const dockClose = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({ mode: "idle", docked: false, tabs: [] }),
  })
  const dockSetRect = vi
    .fn()
    .mockResolvedValue({ ok: true, value: initialStatus })
  const dockSetInputFocus = vi
    .fn()
    .mockResolvedValue({ ok: true, value: { suppressed: true } })
  const dockNewTab = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({
      tabs: [
        ...initialStatus.tabs,
        { targetId: "tab-3", url: "about:blank", title: "", active: true },
      ],
      activeTargetId: "tab-3",
    }),
  })
  const dockActivateTab = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({
      activeTargetId: "tab-2",
      tabs: initialStatus.tabs.map((t) => ({
        ...t,
        active: t.targetId === "tab-2",
      })),
    }),
  })
  const dockCloseTab = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({
      tabs: [initialStatus.tabs[0]],
      activeTargetId: "tab-1",
    }),
  })
  const dockNavigate = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({
      tabs: [
        {
          targetId: "tab-1",
          url: "https://heyditto.ai/",
          title: "HeyDitto",
          active: true,
        },
        initialStatus.tabs[1],
      ],
      activeTargetId: "tab-1",
    }),
  })
  const dockBack = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({ canGoBack: false, canGoForward: true }),
  })
  const dockForward = vi.fn().mockResolvedValue({
    ok: true,
    value: makeDockStatus({ canGoBack: true, canGoForward: false }),
  })
  const dockReload = vi
    .fn()
    .mockResolvedValue({ ok: true, value: initialStatus })

  window.dittoDesktop = {
    platform: "electron",
    localBrowser: {
      dockOpen,
      dockUndock,
      dockClose,
      dockSetRect,
      dockSetInputFocus,
      dockNewTab,
      dockActivateTab,
      dockCloseTab,
      dockNavigate,
      dockBack,
      dockForward,
      dockReload,
      onDockStatus: vi.fn((cb) => {
        dockListener = cb
        return () => {
          dockListener = null
        }
      }),
    },
  } as unknown as Window["dittoDesktop"]

  return {
    dockOpen,
    dockUndock,
    dockClose,
    dockSetRect,
    dockSetInputFocus,
    dockNewTab,
    dockActivateTab,
    dockCloseTab,
    dockNavigate,
    dockBack,
    dockForward,
    dockReload,
    emitDockStatus: (next: DesktopLocalBrowserDockStatus) =>
      dockListener?.(next),
  }
}

beforeEach(() => {
  mocks.localComputersEnabled = false
  mocks.toastError.mockReset()
  closeDockedBrowser()
  delete window.dittoDesktop
})

afterEach(() => {
  cleanup()
  closeDockedBrowser()
  delete window.dittoDesktop
})

describe("DockedLocalBrowser", () => {
  it("stays hidden when local_computers feature flag is OFF", () => {
    installLocalBrowserMock()
    openDockedBrowser()
    render(() => <DockedLocalBrowser />)
    flush()
    expect(screen.queryByTestId("docked-local-browser")).toBeNull()
  })

  it("expands and restores the same dock without reopening its tabs", async () => {
    mocks.localComputersEnabled = true
    const api = installLocalBrowserMock()
    openDockedBrowser("https://example.com")
    const [expanded, setExpanded] = createSignal(false)
    const [native, setNative] = createSignal(false)
    const [mini, setMini] = createSignal(false)
    render(() => (
      <DockedLocalBrowser
        expanded={expanded()}
        nativeChat={native()}
        compactChat={mini()}
        onExpand={setExpanded}
      />
    ))
    await waitFor(() => expect(api.dockOpen).toHaveBeenCalledOnce())
    const pane = screen.getByTestId("docked-local-browser")
    const width = pane.style.width
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand browser" })
    )
    expect(pane.style.width).toBe("100%")
    setMini(true)
    flush()
    expect(pane.style.paddingBottom).toBe("60px")
    setNative(true)
    flush()
    expect(document.getElementById("main-content")).toBe(pane)
    expect(pane.style.paddingBottom).toBe("")
    setMini(false)
    flush()
    expect(pane.style.paddingBottom).toBe("")
    setNative(false)
    setMini(true)
    flush()
    expect(pane.id).toBe("")
    expect(pane.style.paddingBottom).toBe("60px")
    expect(screen.queryByTestId("docked-browser-resizer")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Exit full view" })
    )
    expect(pane.style.width).toBe(width)
    expect(api.dockOpen).toHaveBeenCalledOnce()
  })

  it("renders tab strip and toolbar wired to CDP when local_computers is ON", async () => {
    mocks.localComputersEnabled = true
    const api = installLocalBrowserMock()
    openDockedBrowser("https://example.com")
    render(() => <DockedLocalBrowser />)
    flush()

    await waitFor(() => {
      expect(api.dockOpen).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId("docked-tab-tab-1")).toBeInTheDocument()
      expect(screen.getByTestId("docked-tab-tab-2")).toBeInTheDocument()
    })

    const urlInput = screen.getByTestId(
      "docked-browser-url-input"
    ) as HTMLInputElement
    expect(urlInput.value).toBe("https://example.com/")

    // Focus/blur suppresses Chrome focus stealing while typing.
    fireEvent.focus(urlInput)
    flush()
    expect(api.dockSetInputFocus).toHaveBeenCalledWith(true)
    fireEvent.input(urlInput, { target: { value: "heyditto.ai" } })
    flush()
    fireEvent.submit(urlInput.closest("form")!)
    await waitFor(() => {
      expect(api.dockNavigate).toHaveBeenCalledWith("heyditto.ai", "tab-1")
    })
    fireEvent.blur(urlInput)
    flush()
    expect(api.dockSetInputFocus).toHaveBeenCalledWith(false)
    await waitFor(() =>
      expect(screen.getByTestId("docked-browser-back")).not.toBeDisabled()
    )

    // Back enabled, Forward disabled initially.
    const backBtn = screen.getByTestId("docked-browser-back")
    const forwardBtn = screen.getByTestId("docked-browser-forward")
    expect(backBtn).not.toBeDisabled()
    expect(forwardBtn).toBeDisabled()
    fireEvent.click(backBtn)
    await waitFor(() => expect(api.dockBack).toHaveBeenCalledWith("tab-1"))
    await waitFor(() => expect(forwardBtn).not.toBeDisabled())
    fireEvent.click(forwardBtn)
    await waitFor(() => expect(api.dockForward).toHaveBeenCalledWith("tab-1"))
    await waitFor(() =>
      expect(screen.getByTestId("docked-browser-reload")).not.toBeDisabled()
    )

    // Reload, switch tab, new tab, close tab.
    fireEvent.click(screen.getByTestId("docked-browser-reload"))
    await waitFor(() => expect(api.dockReload).toHaveBeenCalledWith("tab-1"))
    await waitFor(() =>
      expect(screen.getByTestId("docked-browser-reload")).not.toBeDisabled()
    )

    fireEvent.click(screen.getByTestId("docked-tab-tab-2"))
    await waitFor(() =>
      expect(api.dockActivateTab).toHaveBeenCalledWith("tab-2")
    )
    await waitFor(() =>
      expect(screen.getByTestId("docked-browser-new-tab")).not.toBeDisabled()
    )

    fireEvent.click(screen.getByTestId("docked-browser-new-tab"))
    await waitFor(() => expect(api.dockNewTab).toHaveBeenCalledWith(""))
    await waitFor(() =>
      expect(screen.getByTestId("docked-browser-new-tab")).not.toBeDisabled()
    )

    fireEvent.click(screen.getByTestId("docked-tab-close-tab-2"))
    await waitFor(() => expect(api.dockCloseTab).toHaveBeenCalledWith("tab-2"))
  })

  it("supports undock fallback and user-closed recovery + macOS fullscreen notice", async () => {
    mocks.localComputersEnabled = true
    const api = installLocalBrowserMock()
    openDockedBrowser()
    render(() => <DockedLocalBrowser />)
    flush()

    await waitFor(() => expect(api.dockOpen).toHaveBeenCalledTimes(1))

    // macOS fullscreen Space notice appears when hostFullScreen is true on darwin.
    api.emitDockStatus(
      makeDockStatus({ hostFullScreen: true, platform: "darwin" })
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("docked-browser-fullscreen-notice")
      ).toBeInTheDocument()
    )

    // When Chrome window is closed by user, show recovery card and allow reopening.
    api.emitDockStatus(
      makeDockStatus({
        mode: "closed_by_user",
        docked: false,
        tabs: [],
        userClosedAt: Date.now(),
      })
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("docked-browser-closed-card")
      ).toBeInTheDocument()
    )

    fireEvent.click(screen.getByTestId("docked-browser-reopen"))
    await waitFor(() => {
      expect(api.dockOpen).toHaveBeenCalledTimes(2)
      expect(screen.queryByTestId("docked-browser-closed-card")).toBeNull()
      expect(screen.getByTestId("docked-browser-undock")).not.toBeDisabled()
    })

    // Undock pops Chrome out into a standalone window and closes the docked pane.
    fireEvent.click(screen.getByTestId("docked-browser-undock"))
    await waitFor(() =>
      expect(api.dockUndock).toHaveBeenCalledWith({ persistPreference: false })
    )
    await waitFor(() =>
      expect(screen.queryByTestId("docked-local-browser")).toBeNull()
    )
  })

  it("supports keyboard tab switching via arrow keys and keeps pane open when dockClose fails", async () => {
    mocks.localComputersEnabled = true
    const api = installLocalBrowserMock()
    openDockedBrowser()
    render(() => <DockedLocalBrowser />)
    flush()

    await waitFor(() => {
      expect(screen.getByTestId("docked-tab-tab-1")).toBeInTheDocument()
      expect(screen.getByTestId("docked-browser-close")).not.toBeDisabled()
    })

    const tab1 = screen.getByTestId("docked-tab-tab-1")
    const tab2 = screen.getByTestId("docked-tab-tab-2")
    const closeTab1 = screen.getByTestId("docked-tab-close-tab-1")
    // Close button must not be nested inside role="tab".
    expect(tab1.contains(closeTab1)).toBe(false)

    tab1.focus()
    fireEvent.keyDown(tab1, { key: "ArrowRight" })
    expect(document.activeElement).toBe(tab2)
    await waitFor(() => {
      expect(api.dockActivateTab).toHaveBeenCalledWith("tab-2")
      expect(screen.getByTestId("docked-tab-tab-2")).toHaveAttribute(
        "aria-selected",
        "true"
      )
      expect(screen.getByTestId("docked-browser-close")).not.toBeDisabled()
    })

    // Failed dockClose reports an error and keeps the pane visible.
    api.dockClose.mockResolvedValueOnce({
      ok: false,
      code: "close_failed",
      error: "Chrome refused to close.",
    })
    fireEvent.click(screen.getByTestId("docked-browser-close"))
    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith("Chrome refused to close.")
      expect(screen.getByTestId("docked-local-browser")).toBeInTheDocument()
    })

    // Separator is keyboard-operable (ArrowLeft widens, Home jumps to min).
    const resizer = screen.getByTestId("docked-browser-resizer")
    expect(resizer.getAttribute("tabindex")).toBe("0")
    const beforeWidth = Number(resizer.getAttribute("aria-valuenow"))
    fireEvent.keyDown(resizer, { key: "ArrowLeft" })
    flush()
    expect(Number(resizer.getAttribute("aria-valuenow"))).toBeGreaterThan(
      beforeWidth
    )

    // Re-calling openDockedBrowser while mounted in closed_by_user re-triggers dockOpen.
    api.emitDockStatus(
      makeDockStatus({
        mode: "closed_by_user",
        docked: false,
        tabs: [],
        userClosedAt: Date.now(),
      })
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("docked-browser-closed-card")
      ).toBeInTheDocument()
    )
    openDockedBrowser()
    flush()
    await waitFor(() => expect(api.dockOpen).toHaveBeenCalledTimes(2))
  })

  it("undocks the native browser without persisting preference when unmounted while docked", async () => {
    mocks.localComputersEnabled = true
    const api = installLocalBrowserMock()
    openDockedBrowser()
    const { unmount } = render(() => <DockedLocalBrowser />)
    flush()

    await waitFor(() => {
      expect(api.dockOpen).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId("docked-tab-tab-1")).toBeInTheDocument()
    })
    expect(api.dockUndock).not.toHaveBeenCalled()
    expect(dockedBrowserOpen()).toBe(true)

    // Simulates Shell unmounting the dock pane (e.g. viewport narrowed below desktop breakpoint).
    unmount()
    flush()
    expect(api.dockUndock).toHaveBeenCalledWith({ persistPreference: false })
    expect(dockedBrowserOpen()).toBe(false)
  })
})
