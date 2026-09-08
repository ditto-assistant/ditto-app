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
import { createBrowserSession } from "@/api/browserSessions"

vi.mock("@/api/browserSessions", () => ({
  createBrowserSession: vi.fn(),
  listBrowserTabs: vi.fn().mockResolvedValue([]),
  activateBrowserTab: vi.fn(),
  browserViewURL: (path: string) => path,
}))
vi.mock("@/hooks/useHomeScreen", () => ({ closeBrowser: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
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
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }))
    await screen.findByText("Couldn’t open the remote browser")
    expect(screen.getByTitle("Remote browser control")).toBe(iframe)
  })
})
