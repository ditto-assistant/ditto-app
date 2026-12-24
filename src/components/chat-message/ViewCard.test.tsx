import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import served from "./served-views.json"
import { ViewSchema } from "./viewProtocol"

const { copyTextToClipboardMock, toastError } = vi.hoisted(() => ({
  copyTextToClipboardMock: vi.fn(async (_text: string) => true),
  toastError: vi.fn(),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: copyTextToClipboardMock,
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: { error: toastError } }))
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
