import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { Errored, flush, omit } from "solid-js"
import type { ComponentProps } from "@solidjs/web"
import { afterEach, describe, expect, it, vi } from "vitest"
import BrowserSurface from "./BrowserSurface"
import {
  createBrowserSession,
  listBrowserTabs,
  transferBrowserClipboard,
} from "@/api/browserSessions"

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
vi.mock(
  "@/components/notifications/notificationList",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/notifications/notificationList")
    >()),
    getNotificationScopeRevision: () => feedback.scope,
  })
)

vi.mock("@/api/browserSessions", () => ({
  createBrowserSession: vi.fn(),
  listBrowserTabs: vi.fn().mockResolvedValue([]),
  activateBrowserTab: vi.fn(),
  browserViewURL: (path: string) => path,
  transferBrowserClipboard: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ closeBrowser: vi.fn() }))
// Keep these window tests independent of the separately migrated UI primitives.
vi.mock("@/components/ui/button", () => ({
  Button: (
    props: ComponentProps<"button"> & { variant?: string; size?: string }
  ) => <button {...omit(props, "variant", "size")} />,
}))
vi.mock("@/lib/liveDockObstacles", () => ({
  registerComposerOccluder: vi.fn(),
}))

const disconnectLiveView = () =>
  fireEvent(
    window,
    new MessageEvent("message", { data: "browserbase-disconnected" })
  )

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.mocked(listBrowserTabs).mockResolvedValue([])
  vi.mocked(transferBrowserClipboard).mockReset()
  feedback.scope = 0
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
      screen.getByRole("button", { name: "Close browser" })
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
    fireEvent.click(screen.getByRole("button", { name: "Minimize browser" }))
    flush()
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
    expect(iframe.parentElement).toHaveStyle({ display: "none" })
    fireEvent.click(screen.getByRole("button", { name: "Restore browser" }))
    flush()
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
    expect(iframe.parentElement).not.toHaveStyle({ display: "none" })
    expect(createBrowserSession).toHaveBeenCalledTimes(1)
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
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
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
    fireEvent.click(await screen.findByRole("button", { name: "Reconnect" }))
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

  it.each([true, false])(
    "forwards desktop paste through the prompt only in the same account scope (%s)",
    async (sameScope) => {
      vi.stubGlobal("dittoDesktop", { platform: "electron" })
      const readText = vi.fn().mockRejectedValue(new Error("Permission denied"))
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { readText },
      })
      vi.mocked(createBrowserSession).mockResolvedValueOnce({
        id: "qa",
        viewUrl: "/view",
        page: { url: "about:blank", title: "" },
      })
      vi.mocked(transferBrowserClipboard).mockResolvedValue({ text: "" })
      render(() => <BrowserSurface />)
      await screen.findByTitle("Remote browser control")

      fireEvent.click(
        screen.getByRole("button", {
          name: "Paste from clipboard into remote browser",
        })
      )
      const input = await screen.findByRole("textbox", {
        name: "Clipboard text",
      })
      if (!sameScope) feedback.scope += 1
      await fireEvent.paste(input, {
        clipboardData: { getData: () => "synthetic clipboard text" },
      })

      expect(readText).not.toHaveBeenCalled()
      expect(input).toHaveValue("")
      if (sameScope) {
        expect(transferBrowserClipboard).toHaveBeenCalledExactlyOnceWith(
          "paste",
          "synthetic clipboard text"
        )
      } else {
        expect(transferBrowserClipboard).not.toHaveBeenCalled()
      }
    }
  )

  it("carries no chrome beyond the window controls", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view",
      page: { url: "https://heyditto.ai", title: "Ditto" },
    })
    render(() => <BrowserSurface />)
    await screen.findByTitle("Remote browser control")

    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull()
    expect(
      screen.queryByText(/Sign-ins stay inside your isolated browser profile/)
    ).toBeNull()
    expect(
      screen.queryByText("Watch Ditto navigate, or take control at any time.")
    ).toBeNull()
    // A single page is not a choice, so the tab strip stays out of the way.
    expect(screen.queryByRole("tablist")).toBeNull()

    for (const control of [
      "Minimize browser",
      "Maximize browser",
      "Close browser",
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

    fireEvent.click(screen.getByRole("button", { name: "Minimize browser" }))
    flush()
    expect(screen.getByText("Ditto")).toBeInTheDocument()
    // Maximizing a collapsed window is meaningless, so that control is gone.
    expect(
      screen.queryByRole("button", { name: "Maximize browser" })
    ).toBeNull()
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

  it("returns focus to Paste when the desktop prompt is dismissed with Escape", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    await mount()
    const pasteButton = screen.getByRole("button", {
      name: "Paste from clipboard into remote browser",
    })
    pasteButton.focus()
    fireEvent.click(pasteButton)
    const input = await screen.findByRole("textbox", { name: "Clipboard text" })
    await waitFor(() => expect(input).toHaveFocus())
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(input).not.toBeInTheDocument())
    await waitFor(() => expect(pasteButton).toHaveFocus())
  })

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

  it.each(["unmount", "account change"])(
    "drops copied text if the browser scope changes before the response (%s)",
    async (end) => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      })
      let resolve!: (value: { text: string }) => void
      const response = new Promise<{ text: string }>((done) => {
        resolve = done
      })
      vi.mocked(transferBrowserClipboard).mockReturnValueOnce(response)
      const view = await mount()
      fireEvent.click(
        screen.getByRole("button", {
          name: "Copy selected remote browser text",
        })
      )
      expect(transferBrowserClipboard).toHaveBeenCalledExactlyOnceWith("copy")
      if (end === "unmount") view.unmount()
      else feedback.scope += 1
      resolve({ text: "synthetic remote selection" })
      await response
      expect(writeText).not.toHaveBeenCalled()
      expect(feedback.success).not.toHaveBeenCalled()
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
