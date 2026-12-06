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

function renderPreview(
  options: {
    desktop?: boolean
    url?: string
    loadFallback?: (signal: AbortSignal) => Promise<Blob>
    onDownload?: () => Promise<void>
  } = {}
) {
  if (options.desktop) {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
  }

  return render(() => (
    <AppTranslationProvider>
      <PdfPreview
        url={options.url ?? "https://files.example.com/report.pdf"}
        filename="Report.PDF"
        loadFallback={options.loadFallback}
        onDownload={options.onDownload}
      />
    </AppTranslationProvider>
  ))
}

function renderablePdf(pageCount = 1) {
  const pages = Array.from({ length: pageCount }, (_, index) => ({
    getViewport: () => ({ width: 100, height: 150 }),
    render: () => ({ promise: Promise.resolve() }),
    cleanup: vi.fn(),
    pageNumber: index + 1,
  }))

  getDocument.mockReturnValue({
    promise: Promise.resolve({
      numPages: pageCount,
      getPage: async (pageNumber: number) => pages[pageNumber - 1],
    }),
    destroy: vi.fn(),
  })

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    {} as CanvasRenderingContext2D
  )
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (callback) => callback(new Blob(["page"], { type: "image/png" }))
  )

  const OriginalURL = URL
  vi.stubGlobal(
    "URL",
    class extends OriginalURL {
      static createObjectURL() {
        return "blob:http://localhost/rendered-page"
      }
      static revokeObjectURL() {}
    }
  )
}

describe("PDF preview recovery", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640)
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchPdfPreviewBlob.mockRejectedValue(
      new Error("Stored PDF link unavailable")
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    fetchPdfPreviewBlob.mockReset()
    getDocument.mockReset()
  })

  it("loads an API fallback when a stored PDF URL is unavailable", async () => {
    renderablePdf()
    const loadFallback = vi.fn(
      async () => new Blob(["pdf"], { type: "application/pdf" })
    )
    renderPreview({ loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.PDF, page 1" })
    ).toBeVisible()
    expect(loadFallback).toHaveBeenCalledOnce()
  })

  it("loads from the API when no stored URL exists", async () => {
    renderablePdf()
    const loadFallback = vi.fn(
      async () => new Blob(["pdf"], { type: "application/pdf" })
    )
    renderPreview({ url: "", loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.PDF, page 1" })
    ).toBeVisible()
    expect(fetchPdfPreviewBlob).not.toHaveBeenCalled()
    expect(loadFallback).toHaveBeenCalledOnce()
  })

  it("retries API content when a stored URL returns an invalid PDF", async () => {
    renderablePdf()
    const destroy = vi.fn(async () => {})
    fetchPdfPreviewBlob.mockResolvedValueOnce(
      new Blob(["expired URL returned HTML"], { type: "application/pdf" })
    )
    getDocument.mockReturnValueOnce({
      promise: Promise.reject(new Error("Invalid PDF structure")),
      destroy,
    })
    const loadFallback = vi.fn(
      async () => new Blob(["pdf"], { type: "application/pdf" })
    )
    renderPreview({ loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.PDF, page 1" })
    ).toBeVisible()
    expect(loadFallback).toHaveBeenCalledOnce()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it("offers the artifact download from the failure state in Electron", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const onDownload = vi.fn(async () => {})
    renderPreview({ desktop: true, onDownload })

    await fireEvent.click(
      await screen.findByRole("button", { name: "Download PDF" })
    )

    expect(onDownload).toHaveBeenCalledOnce()
  })

  it("retains rendered pages and explains a partial PDF preview", async () => {
    renderablePdf(2)
    getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: async (pageNumber: number) => {
          if (pageNumber === 2) throw new Error("Page render failed")
          return {
            getViewport: () => ({ width: 100, height: 150 }),
            render: () => ({ promise: Promise.resolve() }),
            cleanup: vi.fn(),
          }
        },
      }),
      destroy: vi.fn(),
    })

    renderPreview({
      desktop: true,
      loadFallback: async () => new Blob(["pdf"]),
    })

    expect(
      await screen.findByRole("img", { name: "Report.PDF, page 1" })
    ).toBeVisible()
    expect(
      await screen.findByText("Only 1 of 2 PDF pages could be displayed.")
    ).toBeVisible()
  })

  it("uses the browser's PDF handoff on web when inline rendering fails", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    renderPreview()

    await fireEvent.click(
      await screen.findByRole("button", { name: "Open PDF" })
    )

    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(
        "https://files.example.com/report.pdf",
        "_blank",
        "noopener,noreferrer"
      )
    )
  })
})
