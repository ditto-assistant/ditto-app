import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import served from "./served-views.json"
import { ViewSchema } from "./viewProtocol"

const { copyTextToClipboardMock, toastError, toastSuccess } = vi.hoisted(
  () => ({
    copyTextToClipboardMock: vi.fn(async (_text: string) => true),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
  })
)

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: copyTextToClipboardMock,
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: toastError, success: toastSuccess },
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({ setMessage: vi.fn(), focusMainInput: vi.fn() }),
}))

import { ViewCard } from "./ViewCard"

const views = (served as unknown[]).map((raw) => ViewSchema.parse(raw))
const byType = (type: string) => views.find((v) => v.type === type)!

afterEach(() => {
  cleanup()
  copyTextToClipboardMock.mockClear()
  toastError.mockClear()
  toastSuccess.mockClear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("ViewCard citations", () => {
  const url = "https://example.com/source?ref=parity#details"
  const view = {
    ...byType("table"),
    sources: [
      { title: "Example source", url },
      { title: "Unsupported source", url: "data:text/plain,fixture" },
    ],
  }

  it("offers to copy the exact citation when Electron denies the handoff", async () => {
    const openExternal = vi.fn().mockResolvedValue({ ok: false })
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    const popup = vi.spyOn(window, "open").mockReturnValue(null)
    render(() => <ViewCard view={view} />)
    expect(openExternal).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Example source/ }))

    expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
    expect(popup).not.toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Couldn't open this link.",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Copy link" }),
        })
      )
    )
    await toastError.mock.calls[0][1].action.onClick()
    expect(copyTextToClipboardMock).toHaveBeenCalledExactlyOnceWith(url)
    expect(toastSuccess).toHaveBeenCalledWith("Link copied")
  })

  it("opens the citation in a browser tab and keeps unsupported sources inert", () => {
    const popup = vi.spyOn(window, "open").mockReturnValue(null)
    render(() => <ViewCard view={view} />)
    expect(screen.getByText("Unsupported source")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Unsupported source/ })
    ).not.toBeInTheDocument()
    expect(popup).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: /Example source/ }))
    expect(popup).toHaveBeenCalledExactlyOnceWith(
      url,
      "_blank",
      "noopener,noreferrer"
    )
  })
})

describe("ViewCard copy as Markdown", () => {
  it("copies a table view as a GFM table through the shared clipboard helper", async () => {
    render(() => <ViewCard view={byType("table")} />)
    fireEvent.click(
      screen.getByRole("button", { name: "Copy table as Markdown" })
    )
    await vi.waitFor(() => expect(copyTextToClipboardMock).toHaveBeenCalled())
    const text = copyTextToClipboardMock.mock.calls[0][0]
    expect(text.split("\n").slice(0, 2)).toEqual([
      "| Flight | Departs | Price |",
      "| --- | --- | ---: |",
    ])
    expect(await screen.findByText("Copied!")).toBeTruthy()
  })

  it("reports a failed copy instead of claiming success", async () => {
    copyTextToClipboardMock.mockResolvedValueOnce(false)
    render(() => <ViewCard view={byType("compare")} />)
    fireEvent.click(
      screen.getByRole("button", { name: "Copy table as Markdown" })
    )
    await vi.waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(screen.queryByText("Copied!")).toBeNull()
  })

  it("shows no copy action on views that are not tables", () => {
    for (const type of ["facts", "list", "metric", "timeline"]) {
      const { unmount } = render(() => <ViewCard view={byType(type)} />)
      expect(screen.queryByTestId("view-copy-markdown")).toBeNull()
      unmount()
    }
  })
})
