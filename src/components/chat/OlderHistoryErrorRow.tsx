import { AlertCircle, Loader2, RotateCcw } from "lucide-solid"
import { type Component, createMemo, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import {
  errorActionHandler,
  errorActionLabel,
  type UserFacingError,
} from "@/lib/errors"

export interface OlderHistoryErrorRowProps {
  /** User-facing error from the failed older-messages fetch. */
  error: UserFacingError
  /** A retry is currently in flight. */
  retrying?: boolean
  /** Resolve true only if the same feed needs another retry. */
  onRetry: () => void | Promise<boolean | undefined>
}

/**
 * Inline error row shown at the top of the message list when loading older
 * history fails. Keeps the failure reason and retry action reachable even
 * after the toast dismisses and while the reader is already at scroll top.
 *
 * Intentionally omits `.message-pair` and `data-timeline-entry` so
 * `ChatFeed.css` keeps `overflow-anchor: none` on it.
 */
export const OlderHistoryErrorRow: Component<OlderHistoryErrorRowProps> = (
  props
) => {
  const t = useT()
  const nonRetryAction = createMemo(() => {
    const action = props.error.action
    if (!action || action === "retry" || action === "wait") return undefined
    const handler = errorActionHandler(action)
    const label = errorActionLabel(action, t)
    if (!handler || !label) return undefined
    return {
      label,
      onClick: () => handler(props.error),
    }
  })

  const isRetrying = () => Boolean(props.retrying && !nonRetryAction())

  const handleAction = async (
    event: MouseEvent & { currentTarget: HTMLButtonElement }
  ) => {
    const action = nonRetryAction()
    if (action) {
      action.onClick()
      return
    }
    // A deferred retry keeps its focused button until the request runs.
    // Once it settles, only restore focus dropped by the row disappearing.
    const main =
      event.detail === 0 && event.currentTarget === document.activeElement
        ? event.currentTarget.closest<HTMLElement>("#main-content")
        : null
    const failed = await props.onRetry()
    if (
      failed === undefined ||
      !main?.isConnected ||
      document.activeElement !== document.body
    )
      return
    const replacement = failed
      ? main.querySelector<HTMLButtonElement>(
          '[data-testid="older-history-retry"]'
        )
      : null
    const target = replacement ?? main
    target.focus({ preventScroll: true })
  }

  return (
    <div
      role="alert"
      data-testid="older-history-error"
      class="@container w-full px-2 pt-2 pb-3"
    >
      <div class="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm">
        <div class="flex min-w-0 flex-1 items-start gap-2.5">
          <AlertCircle
            class="mt-0.5 h-4 w-4 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <div class="min-w-0 space-y-0.5">
            <p class="font-medium text-foreground">{props.error.title}</p>
            <p class="text-xs text-muted-foreground">{props.error.message}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleAction}
          disabled={isRetrying()}
          aria-busy={isRetrying() ? "true" : "false"}
          data-testid="older-history-retry"
          class="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-60"
        >
          <Show
            when={isRetrying()}
            fallback={
              <>
                <Show when={!nonRetryAction()}>
                  <RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
                </Show>
                <span>{nonRetryAction()?.label ?? t(msg("Try again"))}</span>
              </>
            }
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>
              <T>Trying again…</T>
            </span>
          </Show>
        </button>
      </div>
    </div>
  )
}
