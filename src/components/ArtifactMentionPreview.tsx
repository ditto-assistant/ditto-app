import { createSignal, Show } from "solid-js"
import { FileText } from "lucide-solid"
import { useAgentArtifactPreview } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useThreads } from "@/hooks/useThreads"

/** The same authorized file viewer is used for documents and image attachments. */
export function ArtifactMentionPreview(props: {
  id: string
  label?: string
  showFile?: boolean
}) {
  const { activeThreadId } = useThreads()
  const agentId = () => activeThreadId() ?? "main"
  const query = useAgentArtifactPreview(agentId, () => props.id)
  const { viewArtifact } = useArtifactViewer()
  const [failedImage, setFailedImage] = createSignal("")
  const data = () => (query.isSuccess ? query.data : undefined)
  const label = () =>
    data()?.artifact.originalFilename ||
    data()?.artifact.title ||
    data()?.artifact.path ||
    props.label ||
    "Attached file"
  const imageURL = () => {
    const result = data()
    if (!result) return ""
    const artifact = result.artifact
    const attachment = result.attachment
    if (
      !(attachment?.contentType || artifact.contentType).startsWith("image/") &&
      artifact.artifactType !== "image_generation"
    )
      return ""
    const url =
      attachment?.previewURL ||
      artifact.previewURL ||
      attachment?.url ||
      attachment?.fileURL ||
      artifact.fileURL ||
      artifact.downloadURL
    return /^(https?:\/\/|data:image\/|blob:|\/[^/])/.test(url) ? url : ""
  }
  const image = () =>
    imageURL() && failedImage() !== imageURL() ? imageURL() : ""
  return (
    <Show when={props.showFile || imageURL()}>
      <button
        type="button"
        onClick={() => viewArtifact(props.id, agentId())}
        aria-label={`Open attachment: ${label()}`}
        title={label()}
        class="inline-flex max-w-full flex-col gap-1 rounded-md p-1 text-left text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
        data-artifact-mention-preview={props.id}
      >
        <Show when={image()}>
          {(url) => (
            <img
              src={url()}
              alt={label()}
              width="160"
              height="112"
              loading="lazy"
              class="h-28 w-40 rounded object-contain bg-muted/40"
              onError={() => setFailedImage(url())}
            />
          )}
        </Show>
        <span class="inline-flex min-h-9 max-w-64 items-center gap-1 text-sm underline underline-offset-2">
          <FileText class="h-4 w-4 shrink-0" aria-hidden="true" />
          <span class="truncate">{label()}</span>
        </span>
        <Show when={query.isError || (imageURL() && !image())}>
          <span class="text-xs text-muted-foreground">
            Preview unavailable · open file
          </span>
        </Show>
      </button>
    </Show>
  )
}
