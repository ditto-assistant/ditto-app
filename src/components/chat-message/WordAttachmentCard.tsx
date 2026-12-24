import { createSignal } from "solid-js"
import { ChevronRight, Download, FileText, Loader2 } from "lucide-solid"
import type { ContentV2 } from "@/api/getMemories"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** Uploaded Word files can arrive before their saved artifact is linked. */
export function WordAttachmentCard(props: { part: ContentV2 }) {
  const t = useT()
  const { viewArtifact } = useArtifactViewer()
  const [downloading, setDownloading] = createSignal(false)
  // Guard repeated events before the deferred disabled state is flushed.
  const state = { pending: false }
  const filename = () => props.part.originalFilename || "document.docx"

  const download = async () => {
    if (state.pending) return
    state.pending = true
    setDownloading(true)
    try {
      const { saveRemoteFile } = await import("@/lib/artifactFileDownload")
      await saveRemoteFile(props.part.content, filename())
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't download the file")),
        where: "Chat attachment",
        onRetry: () => {
          void download()
        },
      })
    } finally {
      state.pending = false
      setDownloading(false)
    }
  }

  return (
    <button
      type="button"
      class="flex items-center gap-3 p-3 border border-border rounded-md bg-muted/20 hover:bg-muted/40 transition-colors cursor-pointer w-full text-left disabled:cursor-wait disabled:opacity-60"
      disabled={downloading()}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (props.part.artifactId) {
          // FilePreview owns the Word feature gate and its unavailable-file UI.
          viewArtifact(props.part.artifactId)
        } else {
          void download()
        }
      }}
      aria-label={
        props.part.artifactId
          ? t(msg("Open Word document: {{name}}"), { name: filename() })
          : t(msg("Download Word document: {{name}}"), { name: filename() })
      }
    >
      <FileText size={20} class="text-muted-foreground shrink-0" />
      <div class="flex-1 min-w-0">
        <p class="text-sm font-medium">{t(msg("Word Document"))}</p>
        <p class="text-xs text-muted-foreground truncate">{filename()}</p>
      </div>
      {downloading() ? (
        <Loader2
          size={16}
          class="animate-spin text-muted-foreground shrink-0"
        />
      ) : props.part.artifactId ? (
        <ChevronRight size={16} class="text-muted-foreground shrink-0" />
      ) : (
        <Download size={16} class="text-muted-foreground shrink-0" />
      )}
    </button>
  )
}
