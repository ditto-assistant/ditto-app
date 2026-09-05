import { createSignal, Show } from "solid-js"
import { FileText } from "lucide-solid"
import { useAgentArtifactPreview } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { isImageArtifact } from "@/lib/artifactTypes"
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
    if (!isImageArtifact(artifact, attachment)) return ""
    return (
      [
        artifact.previewURL,
        attachment?.previewURL,
        artifact.downloadURL,
        attachment?.url,
        artifact.fileURL,
        attachment?.fileURL,
      ].find(
        (url) => url && /^(https?:\/\/|data:image\/|blob:|\/[^/])/.test(url)
      ) || ""
    )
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
        class="inline-flex max-w-full items-center gap-2 rounded-md p-1 text-left text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
        data-artifact-mention-preview={props.id}
      >
        <Show when={image()}>
          {(url) => (
            <img
              src={url()}
              alt={label()}
              width="44"
              height="44"
              loading="lazy"
              class="h-11 w-11 shrink-0 rounded object-cover bg-muted/40"
              onError={() => setFailedImage(url())}
            />
          )}
        </Show>
        <span class="inline-flex min-h-9 max-w-64 items-center gap-1 text-sm underline underline-offset-2">
          <Show when={!image()}>
            <FileText class="h-4 w-4 shrink-0" aria-hidden="true" />
          </Show>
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
