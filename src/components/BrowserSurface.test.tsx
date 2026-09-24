import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { ErrorBoundary } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import BrowserSurface from "./BrowserSurface"
import {
  createBrowserSession,
  listBrowserTabs,
  transferBrowserClipboard,
} from "@/api/browserSessions"

vi.mock("@/api/browserSessions", () => ({
  createBrowserSession: vi.fn(),
  listBrowserTabs: vi.fn().mockResolvedValue([]),
  activateBrowserTab: vi.fn(),
  browserViewURL: (path: string) => path,
  transferBrowserClipboard: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ closeBrowser: vi.fn() }))

const disconnectLiveView = () =>
  fireEvent(
    window,
    new MessageEvent("message", { data: "browserbase-disconnected" })
  )

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.mocked(listBrowserTabs).mockResolvedValue([])
  vi.mocked(transferBrowserClipboard).mockReset()
})

describe("BrowserSurface connection failures", () => {
  it("preserves the single-use-ticket iframe across minimize and restore", async () => {
    vi.mocked(createBrowserSession).mockResolvedValueOnce({
      id: "qa",
      viewUrl: "/view?ticket=single-use",
      page: { url: "about:blank", title: "" },
    })
    render(() => <BrowserSurface />)
    const iframe = await screen.findByTitle("Remote browser control")
    fireEvent.click(screen.getByRole("button", { name: "Minimize browser" }))
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
    expect(iframe.parentElement).toHaveStyle({ display: "none" })
    fireEvent.click(screen.getByRole("button", { name: "Restore browser" }))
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
      <ErrorBoundary fallback={<div>Chat crashed</div>}>
        <BrowserSurface />
      </ErrorBoundary>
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
  })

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
    expect(screen.getByText("Ditto")).toBeInTheDocument()
    // Maximizing a collapsed window is meaningless, so that control is gone.
    expect(
      screen.queryByRole("button", { name: "Maximize browser" })
    ).toBeNull()
  })
})
