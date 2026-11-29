import { AlertCircle, Download, ExternalLink, Loader2 } from "lucide-solid"
import * as pdfjs from "pdfjs-dist"
// oxlint-disable-next-line import/default -- Vite ?url imports resolve to a URL string at build time.
import pdfWorkerURL from "pdfjs-dist/build/pdf.worker.mjs?url"
import {
  type Component,
  createEffect,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import { downloadObjectURL, normalizeFilename } from "@/lib/artifactDownloads"
import { saveRemoteFile } from "@/lib/artifactFileDownload"
import { copyTextToClipboard } from "@/lib/clipboard"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { fetchPdfPreviewBlob, isDittoAPIURL } from "@/lib/pdfPreview"
import { isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"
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
  url: string
  filename: string
  loadFallback?: (signal: AbortSignal) => Promise<Blob>
  onDownload?: () => Promise<void>
  downloading?: boolean
  class?: string
}> = (props) => {
  const t = useT()
  const desktop = isDesktopApp()
  const [pages, setPages] = createSignal<PdfPagePreview[]>([])
  const [pageCount, setPageCount] = createSignal(0)
  const [renderedCount, setRenderedCount] = createSignal(0)
  const [error, setError] = createSignal<Error | null>(null)
  const [isLoading, setIsLoading] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [linkRecovery, setLinkRecovery] = createSignal<{
    source: string
    href: string
    feedback: string
  }>()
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

  createEffect(
    () => ({
      sourceURL: props.url,
      loadFallback: props.loadFallback,
      width: containerWidth(),
    }),
    ({ sourceURL, loadFallback, width }) => {
      if ((!sourceURL && !loadFallback) || width <= 0) return

      let disposed = false
      const controller = new AbortController()
      let loadingTask: pdfjs.PDFDocumentLoadingTask | undefined
      const objectURLs: string[] = []

      setPages([])
      setPageCount(0)
      setRenderedCount(0)
      setError(null)
      setIsLoading(true)

      const loadBlob = () => {
        if (!sourceURL && loadFallback) return loadFallback(controller.signal)
        return fetchPdfPreviewBlob(sourceURL).catch((cause: unknown) => {
          if (!loadFallback || disposed) throw cause
          return loadFallback(controller.signal)
        })
      }

      const render = async () => {
        const blob = await loadBlob()
        const bytes = new Uint8Array(await blob.arrayBuffer())
        if (disposed) return
        loadingTask = pdfjs.getDocument({ data: bytes })
        const pdf = await loadingTask.promise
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
          if (disposed) return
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
    }
  )

  const openPDF = () => {
    window.open(props.url, "_blank", "noopener,noreferrer")
  }

  const downloadPDF = async () => {
    if (saving() || props.downloading) return
    const { url, onDownload } = props
    const stillCurrent = () =>
      containerRef?.isConnected &&
      url === props.url &&
      onDownload === props.onDownload
    setLinkRecovery(undefined)
    setSaving(true)
    try {
      if (onDownload) {
        await onDownload()
        return
      }
      const name = normalizeFilename(props.filename, "file.pdf") || "file.pdf"
      const filename = /\.pdf$/i.test(name) ? name : `${name}.pdf`
      if (url.startsWith("blob:")) {
        downloadObjectURL(url, filename)
      } else {
        await saveRemoteFile(url, filename)
      }
    } catch (error) {
      if (!stillCurrent()) return
      // Direct attachments can require a top-level request in the browser.
      const link = onDownload ? null : URL.parse(url, window.location.href)
      if (
        link?.protocol === "https:" &&
        !link.username &&
        !link.password &&
        !isDittoAPIURL(link.href)
      ) {
        try {
          await openURLForCurrentPlatform(link.href)
        } catch {
          if (stillCurrent()) {
            setLinkRecovery({
              source: url,
              href: link.href,
              feedback: t(msg("Failed to download file")),
            })
          }
        }
        return
      }
      console.error("Failed to save PDF:", error)
      toast.error(t(msg("Failed to download file")))
    } finally {
      setSaving(false)
    }
  }

  const recoveryLink = () => {
    const link = linkRecovery()
    return link?.source === props.url && !props.onDownload ? link : undefined
  }

  const copyLink = async () => {
    const link = recoveryLink()
    if (!link) return
    const copied = await copyTextToClipboard(link.href)
    if (link !== recoveryLink()) return
    setLinkRecovery({
      ...link,
      feedback: copied
        ? t(msg("Link copied"))
        : t(msg("Failed to copy to clipboard")),
    })
  }

  const recoveryAction = () => (
    <Show
      when={desktop}
      fallback={
        <Button size="sm" variant="outline" onClick={openPDF}>
          <ExternalLink class="h-4 w-4" />
          <T>Open PDF</T>
        </Button>
      }
    >
      <div class="flex flex-wrap items-center justify-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={saving() || props.downloading}
          onClick={() => void downloadPDF()}
        >
          <Download class="h-4 w-4" />
          <T>Download PDF</T>
        </Button>
        <Show when={recoveryLink()}>
          {(link) => (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copyLink()}
              >
                <T>Copy link</T>
              </Button>
              <span role="status" class="text-xs text-muted-foreground">
                {link().feedback}
              </span>
            </>
          )}
        </Show>
      </div>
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
                <Show when={!desktop}>
                  <p class="mt-1 max-w-sm text-xs text-muted-foreground">
                    <T>
                      Ditto could not render this PDF inline. You can still open
                      the file directly.
                    </T>
                  </p>
                </Show>
              </div>
              {recoveryAction()}
            </Show>
          </div>
        }
      >
        <div class="h-full min-h-0 overflow-auto bg-background">
          <Show when={error()}>
            <div class="sticky top-2 z-10 mx-2 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm shadow-sm">
              <p role="status">
                {t(
                  msg(
                    "Only {{rendered}} of {{total}} PDF pages could be displayed."
                  ),
                  {
                    rendered: renderedCount(),
                    total: pageCount(),
                  }
                )}
              </p>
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
