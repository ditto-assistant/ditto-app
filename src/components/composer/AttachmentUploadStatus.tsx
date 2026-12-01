import { Match, Show, Switch } from "solid-js"
import {
  AlertTriangle,
  Check,
  Clock,
  Loader2,
  RotateCw,
  WifiOff,
} from "lucide-solid"
import { msg, useT } from "@/i18n"
import type { AttachmentUploadSnapshot } from "@/lib/attachmentUploads"
import type { AttachmentUploadSummary as Summary } from "@/lib/attachmentUploadSummary"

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
  const badge =
    "absolute bottom-0.5 left-0.5 flex h-5 w-5 items-center justify-center rounded-full pointer-events-none"

  return (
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
      </Match>
    </Switch>
  )
}

/**
 * One line beside the attachment chips that says, in words, where the set
 * stands (FB-84): uploading, waiting for the network, failed, ready to send,
 * or uploading at Send. Announced politely to screen readers.
 */
export function AttachmentUploadSummaryLine(props: {
  summary: Summary | null
  onRetryFailed: () => void
}) {
  const t = useT()
  const plural = (n: number, one: string, many: string) =>
    n === 1 ? one : many
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="attachment-upload-summary"
      data-upload-summary={props.summary?.kind ?? "none"}
      class="self-end"
    >
      <Show when={props.summary}>
        {(summary) => (
          <span class="flex items-center gap-1.5 rounded-full border border-border bg-background/90 px-2.5 py-1 text-xs text-foreground/80 shadow-sm backdrop-blur-md">
            <Switch>
              <Match when={summary().kind === "failed"}>
                <AlertTriangle
                  class="h-3.5 w-3.5 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <span>
                  {plural(
                    summary().failed,
                    t(msg("1 upload failed")),
                    t(msg("{{n}} uploads failed"), { n: summary().failed })
                  )}
                </span>
                <button
                  type="button"
                  class="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    props.onRetryFailed()
                  }}
                >
                  {t(msg("Retry"))}
                </button>
              </Match>
              <Match when={summary().kind === "waiting-online"}>
                <WifiOff class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t(msg("Waiting for network to upload"))}</span>
              </Match>
              <Match when={summary().kind === "uploading"}>
                <Loader2
                  class="h-3.5 w-3.5 shrink-0 animate-spin"
                  aria-hidden="true"
                />
                <span>
                  {summary().total === 1
                    ? t(msg("Uploading…"))
                    : t(msg("Uploading · {{ready}} of {{total}} ready"), {
                        ready: summary().ready,
                        total: summary().total,
                      })}
                </span>
              </Match>
              <Match when={summary().kind === "ready"}>
                <Check
                  class="h-3.5 w-3.5 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
                <span>
                  {plural(
                    summary().total,
                    t(msg("Ready to send")),
                    t(msg("All {{n}} ready to send"), { n: summary().total })
                  )}
                </span>
              </Match>
              <Match when={summary().kind === "deferred"}>
                <Clock class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t(msg("Uploads when you send"))}</span>
              </Match>
            </Switch>
          </span>
        )}
      </Show>
    </div>
  )
}
