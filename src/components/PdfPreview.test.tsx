import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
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

function stubRenderablePdf(pageCount = 1) {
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

function renderPdfPreview(
  options: {
    url?: string
    loadFallback?: (signal: AbortSignal) => Promise<Blob>
    onDownload?: () => Promise<void> | void
    preferDownloadRecovery?: boolean
  } = {}
) {
  return render(() => (
    <AppTranslationProvider>
      <PdfPreview
        url={
          options.url !== undefined
            ? options.url
            : "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Signature=expired"
        }
        filename="Report.pdf"
        loadFallback={options.loadFallback}
        onDownload={options.onDownload}
        preferDownloadRecovery={options.preferDownloadRecovery}
      />
    </AppTranslationProvider>
  ))
}

describe("PdfPreview expiry recovery", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640)
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchPdfPreviewBlob.mockRejectedValue(
      new Error("PDF request failed with 403")
    )
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    fetchPdfPreviewBlob.mockReset()
    getDocument.mockReset()
  })

  it("renders from primary URL without calling fallback when healthy", async () => {
    stubRenderablePdf()
    fetchPdfPreviewBlob.mockResolvedValueOnce(
      new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )
    const loadFallback = vi.fn(
      async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )

    renderPdfPreview({ loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    expect(loadFallback).not.toHaveBeenCalled()
  })

  it("recovers via loadFallback when an expired presigned URL returns 403", async () => {
    stubRenderablePdf()
    const loadFallback = vi.fn(
      async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )

    renderPdfPreview({ loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    expect(loadFallback).toHaveBeenCalledOnce()
  })

  it("retries loadFallback when primary URL returns an S3 XML error instead of a PDF", async () => {
    stubRenderablePdf()
    const destroy = vi.fn(async () => {})
    fetchPdfPreviewBlob.mockResolvedValueOnce(
      new Blob(["<Error><Code>AccessDenied</Code></Error>"], {
        type: "application/pdf",
      })
    )
    getDocument.mockReturnValueOnce({
      promise: Promise.reject(new Error("Invalid PDF structure")),
      destroy,
    })
    const loadFallback = vi.fn(
      async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )

    renderPdfPreview({ loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    expect(destroy).toHaveBeenCalledOnce()
    expect(loadFallback).toHaveBeenCalledOnce()
  })

  it("loads directly from loadFallback when no presigned URL is present", async () => {
    stubRenderablePdf()
    const loadFallback = vi.fn(
      async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )

    renderPdfPreview({ url: "", loadFallback })

    expect(
      await screen.findByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    expect(fetchPdfPreviewBlob).not.toHaveBeenCalled()
    expect(loadFallback).toHaveBeenCalledOnce()
  })

  it("shows recovery when loadFallback rejects with an external AbortError while still mounted", async () => {
    const loadFallback = vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError")
    })

    renderPdfPreview({
      loadFallback,
      onDownload: vi.fn(async () => {}),
      preferDownloadRecovery: true,
    })

    expect(
      await screen.findByRole("button", { name: "Download PDF" })
    ).toBeVisible()
    expect(loadFallback).toHaveBeenCalledOnce()
  })

  it("offers Download PDF recovery when preferDownloadRecovery is enabled", async () => {
    const onDownload = vi.fn(async () => {})
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null)

    renderPdfPreview({
      onDownload,
      preferDownloadRecovery: true,
    })

    const button = await screen.findByRole("button", { name: "Download PDF" })
    await fireEvent.click(button)

    expect(onDownload).toHaveBeenCalledOnce()
    expect(openSpy).not.toHaveBeenCalled()
  })

  it("preserves Open PDF fallback when preferDownloadRecovery is off", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null)

    renderPdfPreview({ preferDownloadRecovery: false })

    const button = await screen.findByRole("button", { name: "Open PDF" })
    await fireEvent.click(button)

    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(
        "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Signature=expired",
        "_blank",
        "noopener,noreferrer"
      )
    )
  })

  it("keeps rendered pages, says how many are missing and offers the file", async () => {
    stubRenderablePdf(2)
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
    const onDownload = vi.fn()

    renderPdfPreview({
      loadFallback: async () => new Blob(["pdf"]),
      onDownload,
      preferDownloadRecovery: true,
    })

    expect(
      await screen.findByText("Only 1 of 2 PDF pages could be displayed.")
    ).toBeVisible()
    expect(
      screen.getByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }))
    expect(onDownload).toHaveBeenCalledOnce()
  })

  it("asks to check the connection, and tries again on request", async () => {
    const loadFallback = vi.fn(async () => {
      throw new TypeError("Failed to fetch")
    })
    renderPdfPreview({ url: "", loadFallback })

    expect(
      await screen.findByText("Check your connection and try again.")
    ).toBeVisible()
    expect(screen.queryByText(/could not render this PDF/)).toBeNull()
    const before = loadFallback.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(loadFallback.mock.calls.length).toBe(before + 1))
  })

  it("does not offer Open PDF or promise direct opening when there is no URL", async () => {
    const loadFallback = vi.fn(async () => {
      throw new Error("fallback failed")
    })

    renderPdfPreview({ url: "", loadFallback, preferDownloadRecovery: false })

    expect(await screen.findByText("PDF preview unavailable")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Open PDF" })).toBeNull()
    expect(screen.queryByText(/open the file directly/i)).toBeNull()
  })

  it("does not restart rendering when loadFallback closure identity changes", async () => {
    fetchPdfPreviewBlob.mockResolvedValue(
      new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )
    stubRenderablePdf(1)

    const firstFallback = vi.fn(
      async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )
    const secondFallback = vi.fn(
      async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )
    const [fallback, setFallback] = createSignal<
      ((signal: AbortSignal) => Promise<Blob>) | undefined
    >(() => firstFallback)

    render(() => (
      <AppTranslationProvider>
        <PdfPreview
          url="https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Signature=valid"
          filename="Report.pdf"
          loadFallback={fallback()}
        />
      </AppTranslationProvider>
    ))

    expect(
      await screen.findByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    expect(fetchPdfPreviewBlob).toHaveBeenCalledTimes(1)

    setFallback(() => secondFallback)
    flush()
    await Promise.resolve()

    expect(fetchPdfPreviewBlob).toHaveBeenCalledTimes(1)
    expect(firstFallback).not.toHaveBeenCalled()
    expect(secondFallback).not.toHaveBeenCalled()
  })

  it("does not create a pdf.js task if disposed while blob.arrayBuffer is pending", async () => {
    let resolveBytes!: (value: ArrayBuffer) => void
    const pendingBlob = {
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveBytes = resolve
        }),
    } as unknown as Blob
    fetchPdfPreviewBlob.mockResolvedValueOnce(pendingBlob)

    const { unmount } = renderPdfPreview()
    await waitFor(() => expect(fetchPdfPreviewBlob).toHaveBeenCalledOnce())

    unmount()
    resolveBytes(new TextEncoder().encode("%PDF-1.4").buffer)
    await Promise.resolve()
    await Promise.resolve()

    expect(getDocument).not.toHaveBeenCalled()
  })

  it("restarts rendering when switching between fallback-only PDF loaders", async () => {
    stubRenderablePdf(1)
    const firstFallback = vi.fn(
      async () => new Blob(["%PDF-1.4-first"], { type: "application/pdf" })
    )
    const secondFallback = vi.fn(
      async () => new Blob(["%PDF-1.4-second"], { type: "application/pdf" })
    )
    const [fallback, setFallback] = createSignal<
      ((signal: AbortSignal) => Promise<Blob>) | undefined
    >(() => firstFallback)

    render(() => (
      <AppTranslationProvider>
        <PdfPreview url="" filename="Report.pdf" loadFallback={fallback()} />
      </AppTranslationProvider>
    ))

    expect(
      await screen.findByRole("img", { name: "Report.pdf, page 1" })
    ).toBeVisible()
    expect(firstFallback).toHaveBeenCalledOnce()

    setFallback(() => secondFallback)
    flush()

    await waitFor(() => expect(secondFallback).toHaveBeenCalledOnce())
    expect(fetchPdfPreviewBlob).not.toHaveBeenCalled()
  })
})
