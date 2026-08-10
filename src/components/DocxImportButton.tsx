import { FileUp, Loader2 } from "lucide-solid"
import { createSignal, onCleanup, Show } from "solid-js"
import { toast } from "sonner-solid"
import { DOCX_CONTENT_TYPE } from "@/lib/docx"
import { encodeValidatedDocxFileInWorker } from "@/lib/docxImport"
import { msg, T, useT } from "@/i18n"
import { getErrorMessage } from "@/types/errors"

export type DocxImportPayload = {
  path: string
  title: string
  fileType: "docx"
  contentType: typeof DOCX_CONTENT_TYPE
  originalFilename: string
  contentBase64: string
}

type Props = {
  disabled?: boolean
  pathExists: (path: string) => boolean
  onImport: (payload: DocxImportPayload) => Promise<void>
}

const safeFilename = (name: string) =>
  (name.replace(/\\/g, "/").split("/").pop() || "document.docx")
    .split("")
    .map((character) =>
      character.charCodeAt(0) < 32 || '<>:"|?*'.includes(character)
        ? "-"
        : character
    )
    .join("")
    .trim()

export default function DocxImportButton(props: Props) {
  const t = useT()
  const [importing, setImporting] = createSignal(false)
  let input: HTMLInputElement | undefined
  let controller: AbortController | undefined
  let disposed = false

  onCleanup(() => {
    disposed = true
    controller?.abort()
  })

  const importFile = async (file: File) => {
    if (props.disabled || importing()) return
    if (!file.name.toLowerCase().endsWith(".docx")) {
      toast.error(t(msg("Choose a Word document ending in .docx")))
      return
    }
    const filename = safeFilename(file.name)
    const path = `docs/${filename}`
    if (props.pathExists(path)) {
      toast.error(t(msg("A document already exists at that path")))
      return
    }
    setImporting(true)
    controller = new AbortController()
    try {
      const contentBase64 = await encodeValidatedDocxFileInWorker(
        file,
        controller.signal
      )
      await props.onImport({
        path,
        title: filename.replace(/\.docx$/i, "") || filename,
        fileType: "docx",
        contentType: DOCX_CONTENT_TYPE,
        originalFilename: file.name,
        contentBase64,
      })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        toast.error(
          t(msg("Could not import Word document: {{error}}"), {
            error: getErrorMessage(error),
          })
        )
      }
    } finally {
      controller = undefined
      if (!disposed) {
        setImporting(false)
        if (input) input.value = ""
      }
    }
  }

  return (
    <>
      <button
        type="button"
        class="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        disabled={props.disabled || importing()}
        aria-label={t(msg("Import Word document"))}
        aria-busy={importing()}
        onClick={() => input?.click()}
      >
        <Show when={importing()} fallback={<FileUp class="h-4 w-4" />}>
          <Loader2 class="h-4 w-4 animate-spin" />
        </Show>
        <span class="hidden sm:inline">
          <T>Import Word</T>
        </span>
      </button>
      <input
        ref={(element) => {
          input = element
        }}
        type="file"
        class="sr-only"
        accept={`${DOCX_CONTENT_TYPE},.docx`}
        aria-label={t(msg("Choose Word document to import"))}
        disabled={props.disabled || importing()}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void importFile(file)
        }}
      />
    </>
  )
}
