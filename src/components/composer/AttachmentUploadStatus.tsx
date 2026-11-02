import { Show } from "solid-js"
import { Loader2, RotateCw, WifiOff } from "lucide-solid"
import { msg, useT } from "@/i18n"
import type { AttachmentUploadSnapshot } from "@/lib/attachmentUploads"

/**
 * Upload status for one composer attachment chip (DITTO-835): a spinner while
 * it uploads or retries, a network icon while offline, and a Retry button
 * covering the chip when it failed. Nothing once it is ready. Rendered before
 * the chip's remove button so that button stays on top and clickable.
 */
export function AttachmentUploadStatus(props: {
  state: AttachmentUploadSnapshot | undefined
  name: string
  onRetry: () => void
}) {
  const t = useT()
  const status = () => props.state?.status
  const pending = () =>
    status() === "uploading" ||
    status() === "retrying" ||
    status() === "waiting-online"
  const pendingLabel = () => {
    if (status() === "waiting-online") {
      return t(msg("Waiting for network to upload {{name}}"), {
        name: props.name,
      })
    }
    if (status() === "retrying") {
      return t(msg("Retrying upload of {{name}}"), { name: props.name })
    }
    return t(msg("Uploading {{name}}"), { name: props.name })
  }

  return (
    <>
      <Show when={pending()}>
        <span
          role="status"
          aria-label={pendingLabel()}
          title={pendingLabel()}
          data-upload-status={status()}
          class="absolute bottom-0.5 left-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-background/80 text-foreground/80 pointer-events-none"
        >
          <Show
            when={status() === "waiting-online"}
            fallback={
              <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
            }
          >
            <WifiOff class="h-3 w-3" aria-hidden="true" />
          </Show>
        </span>
      </Show>
      <Show when={status() === "failed"}>
        <button
          type="button"
          data-upload-status="failed"
          aria-label={t(msg("Upload failed. Retry {{name}}"), {
            name: props.name,
          })}
          title={t(msg("Upload failed. Tap to retry."))}
          class="absolute inset-0 flex items-center justify-center bg-destructive/25 text-destructive-foreground ring-2 ring-inset ring-destructive focus-visible:outline-2 focus-visible:outline-ring"
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            props.onRetry()
          }}
        >
          <span class="flex h-6 w-6 items-center justify-center rounded-full bg-destructive">
            <RotateCw class="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      </Show>
    </>
  )
}
