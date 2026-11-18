import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import PdfPreview from "./PdfPreview"

const { fetchPdfPreviewBlob, getDocument } = vi.hoisted(() => ({
  fetchPdfPreviewBlob: vi.fn(),
  getDocument: vi.fn(),
}))
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument,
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

function renderPreview(
  onDownload?: () => Promise<void>,
  loadFallback?: (signal: AbortSignal) => Promise<Blob>
) {
  return render(() => (
    <AppTranslationProvider>
      <PdfPreview
        url={objectURL}
        filename="Report.PDF"
        loadFallback={loadFallback}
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
    getDocument.mockReset()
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

  it("cancels an authenticated recovery request when the preview closes", async () => {
    const loadFallback = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Blob>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          })
        })
    )
    const { unmount } = renderPreview(undefined, loadFallback)
    await waitFor(() => expect(loadFallback).toHaveBeenCalledOnce())

    const signal = loadFallback.mock.calls[0][0]
    expect(signal.aborted).toBe(false)
    unmount()
    expect(signal.aborted).toBe(true)
  })

  it.each([
    { desktop: true, action: "Download PDF" },
    { desktop: false, action: "Open PDF" },
  ])(
    "keeps the rendered page and offers $action when a later page fails",
    async ({ desktop, action }) => {
      if (desktop) vi.stubGlobal("dittoDesktop", { platform: "electron" })
      vi.stubGlobal(
        "URL",
        class extends URL {
          static createObjectURL() {
            return "blob:http://localhost/rendered-page"
          }
          static revokeObjectURL() {}
        }
      )
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
        {} as CanvasRenderingContext2D
      )
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
        (callback) => callback(new Blob())
      )
      fetchPdfPreviewBlob.mockResolvedValue({
        arrayBuffer: async () => new ArrayBuffer(0),
      })
      const page = {
        getViewport: () => ({ width: 100, height: 150 }),
        render: () => ({ promise: Promise.resolve() }),
        cleanup: vi.fn(),
      }
      const getPage = vi
        .fn()
        .mockResolvedValueOnce(page)
        .mockRejectedValueOnce(new Error("Page two failed"))
      getDocument.mockReturnValue({
        promise: Promise.resolve({ numPages: 2, getPage }),
        destroy: vi.fn(),
      })
      const open = vi.spyOn(window, "open").mockReturnValue(null)
      const download = vi.fn(async () => {})
      renderPreview(download)

      expect(
        await screen.findByRole("img", { name: "Report.PDF, page 1" })
      ).toBeInTheDocument()
      expect(
        await screen.findByText("Only 1 of 2 PDF pages could be displayed.")
      ).toBeInTheDocument()
      expect(screen.queryByText("PDF preview unavailable")).toBeNull()
      await fireEvent.click(screen.getByRole("button", { name: action }))

      if (desktop) {
        expect(download).toHaveBeenCalledOnce()
        expect(open).not.toHaveBeenCalled()
      } else {
        expect(open).toHaveBeenCalledWith(
          objectURL,
          "_blank",
          "noopener,noreferrer"
        )
        expect(download).not.toHaveBeenCalled()
      }
    }
  )
})
