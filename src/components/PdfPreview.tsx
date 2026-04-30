import { AlertCircle, ExternalLink, Loader2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { fetchPdfPreviewBlob } from "@/lib/pdfPreview"
import { cn } from "@/lib/utils"

const PdfPreview: Component<{
  url: string
  filename: string
  class?: string
}> = (props) => {
  const [previewURL, setPreviewURL] = createSignal("")
  const [error, setError] = createSignal<Error | null>(null)

  createEffect(() => {
    const sourceURL = props.url
    if (!sourceURL || typeof URL === "undefined") return

    let disposed = false
    let objectURL = ""

    setPreviewURL("")
    setError(null)

    void fetchPdfPreviewBlob(sourceURL)
      .then((blob) => {
        const nextObjectURL = URL.createObjectURL(blob)
        if (disposed) {
          URL.revokeObjectURL(nextObjectURL)
          return
        }
        objectURL = nextObjectURL
        setPreviewURL(nextObjectURL)
      })
      .catch((fetchError: unknown) => {
        if (disposed) return
        const nextError =
          fetchError instanceof Error
            ? fetchError
            : new Error("PDF preview failed")
        console.error("Failed to prepare PDF preview:", nextError)
        setError(nextError)
      })

    onCleanup(() => {
      disposed = true
      if (objectURL) URL.revokeObjectURL(objectURL)
    })
  })

  const openPDF = () => {
    window.open(props.url, "_blank", "noopener,noreferrer")
  }

  return (
    <div class={cn("h-full min-h-0", props.class)}>
      <Show
        when={previewURL()}
        fallback={
          <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
            <Show
              when={error()}
              fallback={
                <>
                  <Loader2 class="h-5 w-5 animate-spin text-muted-foreground" />
                  <p class="text-sm font-medium">Preparing PDF preview</p>
                </>
              }
            >
              <AlertCircle class="h-8 w-8 text-destructive" />
              <div>
                <p class="text-sm font-medium">PDF preview unavailable</p>
                <p class="mt-1 max-w-sm text-xs text-muted-foreground">
                  Ditto could not load this PDF inline. You can still open the
                  file directly.
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={openPDF}>
                <ExternalLink class="h-4 w-4" />
                Open PDF
              </Button>
            </Show>
          </div>
        }
      >
        {(url) => (
          <iframe
            src={url()}
            title={`${props.filename} preview`}
            class="h-full w-full border-0"
          />
        )}
      </Show>
    </div>
  )
}

export default PdfPreview
