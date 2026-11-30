import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import PdfPreview from "./PdfPreview"

vi.mock("@/lib/pdfPreview", () => ({
  fetchPdfPreviewBlob: vi.fn(async () => {
    throw new Error("expired PDF URL")
  }),
}))

class ImmediateResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [{ target } as ResizeObserverEntry],
      this as unknown as ResizeObserver
    )
  }
  unobserve() {}
  disconnect() {}
}

describe("PdfPreview external fallback", () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([false, true])(
    "keeps the raw URL fallback on web only (desktop=%s)",
    async (desktop) => {
      vi.stubGlobal("ResizeObserver", ImmediateResizeObserver)
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800)
      if (desktop) vi.stubGlobal("dittoDesktop", { platform: "electron" })

      render(() => (
        <PdfPreview
          url="https://s3.hippius.com/expired.pdf"
          filename="report.pdf"
        />
      ))
      await screen.findByText(/could not render this PDF inline/i)

      if (desktop) {
        expect(screen.queryByRole("button", { name: "Open PDF" })).toBeNull()
      } else {
        expect(screen.getByRole("button", { name: "Open PDF" })).toBeVisible()
      }
    }
  )
})
