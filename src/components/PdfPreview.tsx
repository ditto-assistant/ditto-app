import { AlertCircle, Download, ExternalLink, Loader2 } from "lucide-solid"
import * as pdfjs from "pdfjs-dist"
// oxlint-disable-next-line import/default -- Vite ?url imports resolve to a URL string at build time.
import pdfWorkerURL from "pdfjs-dist/build/pdf.worker.mjs?url"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import { isConnectionError } from "@/lib/errors"
import { fetchPdfPreviewBlob, isDittoAPIURL } from "@/lib/pdfPreview"
import { cn } from "@/lib/utils"

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerURL

type PdfPagePreview = {
  pageNumber: number
  url: string
  width: number
  height: number
}

const PDF_RENDER_SCALE = 1.5
const MAX_RENDER_WIDTH = 1400

const PdfPreview: Component<{
  sourceKey?: string
  url: string
  filename: string
  loadFallback?: (signal: AbortSignal) => Promise<Blob>
  onDownload?: () => Promise<void> | void
  downloading?: boolean
  preferDownloadRecovery?: boolean
  class?: string
}> = (props) => {
  const t = useT()
  const [pages, setPages] = createSignal<PdfPagePreview[]>([])
  const [pageCount, setPageCount] = createSignal(0)
  const [renderedCount, setRenderedCount] = createSignal(0)
  const [error, setError] = createSignal<Error | null>(null)
  const [attempt, setAttempt] = createSignal(0)
  const [isLoading, setIsLoading] = createSignal(false)
  const [containerWidth, setContainerWidth] = createSignal(0)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX.
  let containerRef: HTMLDivElement | undefined

  onSettled(() => {
    const target = containerRef
    if (!target || typeof ResizeObserver === "undefined") return

    const updateWidth = () => {
      const width = Math.floor(target.clientWidth)
      if (width > 0) setContainerWidth(width)
    }
    updateWidth()

    const observer = new ResizeObserver(updateWidth)
    observer.observe(target)
    return () => observer.disconnect()
  })

  let latestFallback: ((signal: AbortSignal) => Promise<Blob>) | undefined
  createEffect(
    () => props.loadFallback,
    (fallback) => {
      latestFallback = fallback
    }
  )

  const renderSpec = createMemo(
    () => ({
      sourceKey: props.sourceKey ?? "",
      sourceURL: props.url,
      width: containerWidth(),
      fallback: props.loadFallback,
      hasFallback: Boolean(props.loadFallback),
      attempt: attempt(),
    }),
    {
      equals: (prev, next) =>
        prev.sourceKey === next.sourceKey &&
        prev.sourceURL === next.sourceURL &&
        prev.width === next.width &&
        prev.attempt === next.attempt &&
        prev.hasFallback === next.hasFallback &&
        (prev.sourceURL !== "" || prev.fallback === next.fallback),
    }
  )

  createEffect(renderSpec, ({ sourceURL, width, fallback, hasFallback }) => {
    if ((!sourceURL && !hasFallback) || width <= 0) return

    let disposed = false
    const controller = new AbortController()
    let loadingTask: pdfjs.PDFDocumentLoadingTask | undefined
    const objectURLs: string[] = []

    setPages([])
    setPageCount(0)
    setRenderedCount(0)
    setError(null)
    setIsLoading(true)

    const render = async () => {
      const loadPdfDocument = async (blob: Blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        if (disposed || controller.signal.aborted) {
          throw new DOMException("PDF preview disposed", "AbortError")
        }
        loadingTask = pdfjs.getDocument({ data: bytes })
        return loadingTask.promise
      }

      let pdf: pdfjs.PDFDocumentProxy
      if (sourceURL) {
        try {
          const blob = await fetchPdfPreviewBlob(sourceURL, controller.signal)
          pdf = await loadPdfDocument(blob)
        } catch (primaryError) {
          const currentFallback = latestFallback
          if (!currentFallback || disposed || controller.signal.aborted) {
            throw primaryError
          }
          await loadingTask?.destroy()
          loadingTask = undefined
          const fallbackBlob = await currentFallback(controller.signal)
          if (disposed || controller.signal.aborted) return
          pdf = await loadPdfDocument(fallbackBlob)
        }
      } else {
        const currentFallback = fallback ?? latestFallback
        if (!currentFallback) throw new Error("No PDF source is available")
        const fallbackBlob = await currentFallback(controller.signal)
        if (disposed || controller.signal.aborted) return
        pdf = await loadPdfDocument(fallbackBlob)
      }
      if (disposed) return

      setPageCount(pdf.numPages)
      const renderWidth = Math.min(width, MAX_RENDER_WIDTH)

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        if (disposed) return

        const page = await pdf.getPage(pageNumber)
        const baseViewport = page.getViewport({ scale: 1 })
        const cssScale = renderWidth / baseViewport.width
        const outputScale = Math.min(
          window.devicePixelRatio || 1,
          PDF_RENDER_SCALE
        )
        const viewport = page.getViewport({ scale: cssScale * outputScale })

        const canvas = document.createElement("canvas")
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.style.width = `${Math.floor(baseViewport.width * cssScale)}px`
        canvas.style.height = `${Math.floor(baseViewport.height * cssScale)}px`

        if (!canvas.getContext("2d", { alpha: false })) {
          throw new Error("Canvas rendering is unavailable")
        }

        // pdfjs-dist 6: RenderParameters accepts `canvas`, not `canvasContext`.
        await page.render({ canvas, viewport }).promise
        if (disposed) return

        const pageBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png")
        )
        if (!pageBlob) throw new Error("PDF page rendering failed")

        const pageURL = URL.createObjectURL(pageBlob)
        objectURLs.push(pageURL)
        setPages((current) => [
          ...current,
          {
            pageNumber,
            url: pageURL,
            width: Math.floor(baseViewport.width * cssScale),
            height: Math.floor(baseViewport.height * cssScale),
          },
        ])
        setRenderedCount(pageNumber)
        page.cleanup()
      }
    }

    void render()
      .catch((renderError: unknown) => {
        if (disposed || controller.signal.aborted) return
        const nextError =
          renderError instanceof Error
            ? renderError
            : new Error("PDF preview failed")
        console.error("Failed to render PDF preview:", nextError)
        setError(nextError)
      })
      .finally(() => {
        if (!disposed) setIsLoading(false)
      })

    return () => {
      disposed = true
      controller.abort()
      void loadingTask?.destroy()
      for (const objectURL of objectURLs) {
        URL.revokeObjectURL(objectURL)
      }
    }
  })

  // An API content URL needs the bearer token, so a new tab cannot open it;
  // offer the authenticated download instead of a link that lands on 401.
  const downloadRecovery = () =>
    Boolean(
      props.onDownload &&
      (props.preferDownloadRecovery || (props.url && isDittoAPIURL(props.url)))
    )

  const openPDF = () => {
    if (!props.url) return
    window.open(props.url, "_blank", "noopener,noreferrer")
  }

  const recoveryAction = () => (
    <Show
      when={downloadRecovery()}
      fallback={
        <Show when={props.url}>
          <Button size="sm" variant="outline" onClick={openPDF}>
            <ExternalLink class="h-4 w-4" />
            <T>Open PDF</T>
          </Button>
        </Show>
      }
    >
      <Button
        size="sm"
        variant="outline"
        disabled={props.downloading}
        onClick={() => void props.onDownload?.()}
      >
        <Download class="h-4 w-4" />
        <T>Download PDF</T>
      </Button>
    </Show>
  )

  return (
    <div ref={containerRef} class={cn("h-full min-h-0", props.class)}>
      <Show
        when={pages().length > 0}
        fallback={
          <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
            <Show
              when={error()}
              fallback={
                <>
                  <Loader2 class="h-5 w-5 animate-spin text-muted-foreground" />
                  <p class="text-sm font-medium">
                    <T>Preparing PDF preview</T>
                  </p>
                </>
              }
            >
              <AlertCircle class="h-8 w-8 text-destructive" />
              <div>
                <p class="text-sm font-medium">
                  <T>PDF preview unavailable</T>
                </p>
                <p class="mt-1 max-w-sm text-xs text-muted-foreground">
                  <Show
                    when={!isConnectionError(error())}
                    fallback={<T>Check your connection and try again.</T>}
                  >
                    <Show
                      when={downloadRecovery()}
                      fallback={
                        <Show when={props.url}>
                          <T>
                            Ditto could not render this PDF inline. You can
                            still open the file directly.
                          </T>
                        </Show>
                      }
                    >
                      <T>
                        Ditto could not render this PDF inline. You can download
                        the original file instead.
                      </T>
                    </Show>
                  </Show>
                </p>
              </div>
              <Show
                when={!isConnectionError(error())}
                fallback={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setAttempt((count) => count + 1)}
                  >
                    <T>Try again</T>
                  </Button>
                }
              >
                {recoveryAction()}
              </Show>
            </Show>
          </div>
        }
      >
        <div class="h-full min-h-0 overflow-auto bg-background">
          <Show when={error()}>
            <div
              class="sticky top-2 z-10 mx-auto mb-2 flex w-fit max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-2 rounded-md border border-border bg-card/95 px-3 py-2 text-center text-xs text-muted-foreground shadow-sm backdrop-blur"
              role="status"
            >
              <span>
                <T>
                  Only <Var>{renderedCount()}</Var> of <Var>{pageCount()}</Var>{" "}
                  PDF pages could be displayed.
                </T>
              </span>
              {recoveryAction()}
            </div>
          </Show>
          <Show when={isLoading() && renderedCount() < pageCount()}>
            <div class="sticky top-2 z-10 mx-auto mb-2 flex w-fit items-center gap-2 rounded-full border border-border bg-card/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur">
              <Loader2 class="h-3.5 w-3.5 animate-spin" />
              <T>
                Rendering <Var>{renderedCount()}</Var> of{" "}
                <Var>{pageCount()}</Var> pages
              </T>
            </div>
          </Show>
          <div class="mx-auto flex max-w-6xl flex-col items-center gap-2">
            <For each={pages()}>
              {(page) => (
                <figure
                  class="w-full overflow-hidden bg-card"
                  style={{
                    "max-width": `${page.width}px`,
                    "aspect-ratio": `${page.width} / ${page.height}`,
                  }}
                >
                  <img
                    src={page.url}
                    alt={t(msg("{{filename}}, page {{page}}"), {
                      filename: props.filename,
                      page: page.pageNumber,
                    })}
                    class="h-full w-full object-contain"
                    draggable={false}
                  />
                </figure>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}

export default PdfPreview
