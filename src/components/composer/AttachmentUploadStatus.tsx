import { Match, Show, Switch } from "solid-js"
import { Check, Clock, Loader2, RotateCw, WifiOff } from "lucide-solid"
import { msg, useT } from "@/i18n"
import type { AttachmentUploadSnapshot } from "@/lib/attachmentUploads"

/**
 * Upload status for one composer attachment chip (DITTO-835, FB-84): a spinner
 * while it uploads or retries, a network icon while offline, a check once it
 * is ready to send, a clock when it uploads at Send (no AI-processing consent
 * yet), and a Retry button covering the chip when it failed. Rendered before
 * the chip's remove button so that button stays on top and clickable.
 */
export function AttachmentUploadStatus(props: {
  state: AttachmentUploadSnapshot | undefined
  name: string
  /** No upload runs before Send (consent not yet given). */
  deferred?: boolean
  onRetry: () => void
}) {
  const t = useT()
  const status = () => props.state?.status
  const pending = () =>
    status() === "uploading" ||
    status() === "retrying" ||
    status() === "waiting-online"
  const label = () => {
    switch (status()) {
      case "waiting-online":
        return t(msg("Waiting for network to upload {{name}}"), {
          name: props.name,
        })
      case "retrying":
        return t(msg("Retrying upload of {{name}}"), { name: props.name })
      case "uploading":
        return t(msg("Uploading {{name}}"), { name: props.name })
      case "ready":
        return t(msg("{{name}} uploaded"), { name: props.name })
      default:
        return t(msg("{{name}} uploads when you send"), { name: props.name })
    }
  }
  const failedLabel = () =>
    t(msg("Upload failed. Retry {{name}}"), {
      name: props.name,
    })
  const liveAnnouncement = () => {
    switch (status()) {
      case "ready":
        return label()
      case "failed":
        return failedLabel()
      default:
        if (!props.state && props.deferred) return label()
        return ""
    }
  }
  const badge =
    "absolute bottom-0.5 left-0.5 z-[1] flex h-5 w-5 items-center justify-center rounded-full pointer-events-none"

  return (
    <>
      <span aria-live="polite" aria-atomic="true" class="sr-only">
        {liveAnnouncement()}
      </span>
      <Switch>
        <Match when={pending()}>
          <span
            role="status"
            aria-label={label()}
            title={label()}
            data-upload-status={status()}
            class={`${badge} bg-background/90 text-foreground/80 ring-1 ring-border`}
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
        </Match>
        <Match when={status() === "ready"}>
          <span
            role="img"
            aria-label={label()}
            title={label()}
            data-upload-status="ready"
            class={`${badge} bg-emerald-600 text-white`}
          >
            <Check class="h-3 w-3" stroke-width={3} aria-hidden="true" />
          </span>
        </Match>
        <Match when={!props.state && props.deferred}>
          <span
            role="img"
            aria-label={label()}
            title={label()}
            data-upload-status="deferred"
            class={`${badge} bg-background/90 text-muted-foreground ring-1 ring-border`}
          >
            <Clock class="h-3 w-3" aria-hidden="true" />
          </span>
        </Match>
        <Match when={status() === "failed"}>
          <button
            type="button"
            data-upload-status="failed"
            aria-label={failedLabel()}
            title={t(msg("Upload failed. Tap to retry."))}
            class="absolute inset-0 z-[1] flex items-center justify-center bg-destructive/25 text-destructive-foreground ring-2 ring-inset ring-destructive focus-visible:outline-2 focus-visible:outline-ring"
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              // Retry disappears during upload. Keep focus off Remove if Enter repeats.
              const button = event.currentTarget
              if (event.detail === 0 && document.activeElement === button) {
                button
                  .closest<HTMLElement>(".composer-attachment-thumb")
                  ?.focus({ preventScroll: true })
              }
              props.onRetry()
            }}
          >
            <span class="flex h-6 w-6 items-center justify-center rounded-full bg-destructive">
              <RotateCw class="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
        </Match>
      </Switch>
    </>
  )
}
