import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import PdfPreview from "./PdfPreview"

const { fetchPdfPreviewBlob } = vi.hoisted(() => ({
  fetchPdfPreviewBlob: vi.fn(),
}))
vi.mock("@/lib/pdfPreview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pdfPreview")>()),
  fetchPdfPreviewBlob,
}))

class ResizeObserverStub {
  observe() {}
  disconnect() {}
}

const objectURL = "blob:http://localhost/connected-attachment"

function renderPreview(onDownload?: () => Promise<void>) {
  return render(() => (
    <AppTranslationProvider>
      <PdfPreview
        url={objectURL}
        filename="Report.PDF"
        onDownload={onDownload}
      />
    </AppTranslationProvider>
  ))
}

describe("PDF preview fallback", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640)
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchPdfPreviewBlob.mockRejectedValue(new Error("Unavailable"))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    fetchPdfPreviewBlob.mockReset()
  })

  it("downloads a desktop attachment by its existing object URL without reading it again", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const save = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})
    renderPreview()

    await fireEvent.click(
      await screen.findByRole("button", { name: "Download PDF" })
    )

    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    expect(save.mock.contexts[0]).toMatchObject({
      href: objectURL,
      download: "Report.PDF",
    })
    expect(fetchPdfPreviewBlob).toHaveBeenCalledOnce()
  })

  it("uses the owning file surface's download action on desktop", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const download = vi.fn(async () => {})
    const save = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})
    renderPreview(download)

    await fireEvent.click(
      await screen.findByRole("button", { name: "Download PDF" })
    )

    expect(download).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
  })

  it("opens the original PDF in a new tab on web", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    renderPreview()

    await fireEvent.click(
      await screen.findByRole("button", { name: "Open PDF" })
    )

    expect(open).toHaveBeenCalledWith(
      objectURL,
      "_blank",
      "noopener,noreferrer"
    )
  })
})
