import { Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { AlertTriangle } from "@/components/shell/AppIcons"
import {
  getErrorReference,
  sendErrorFeedback,
  toUserFacingError,
} from "@/lib/errors"
import { msg, T, useT } from "@/i18n"
import { DittoHTTPError } from "@/types/errors"
import { SecondaryAction } from "./WorkflowActions"

/**
 * Why a run or workflow someone asked to open can't be shown, with the
 * reference the team looks it up by (DITTO-1227). A run that was deleted, or
 * that this account can't open, says so and offers somewhere to go instead of
 * spinning on "Running…" or quietly showing the list. Anything else is a
 * failed load: Retry, and Send feedback when retrying is not the fix.
 */
export function RunUnavailable(props: {
  error: unknown
  subject: "run" | "workflow"
  where: string
  onRetry?: () => void
  /** Where to go instead (Open workflow, Back to workflows). */
  children?: JSX.Element
}) {
  const t = useT()
  const status = () =>
    props.error instanceof DittoHTTPError ? props.error.status : undefined
  const gone = () => status() === 404
  const denied = () => status() === 401 || status() === 403
  const reference = () => getErrorReference(props.error)
  const failure = () =>
    toUserFacingError(props.error, t, {
      operation:
        props.subject === "run"
          ? t(msg("Couldn't load this run"))
          : t(msg("Couldn't load this workflow")),
    })
  const message = () => {
    if (gone())
      return props.subject === "run"
        ? t(msg("This run was deleted, or it isn't in this account."))
        : t(msg("This workflow was deleted, or it isn't in this account."))
    if (denied())
      return props.subject === "run"
        ? t(msg("You don't have access to this run."))
        : t(msg("You don't have access to this workflow."))
    return failure().title
  }
  return (
    <div
      role="alert"
      data-run-unavailable={gone() ? "gone" : denied() ? "denied" : "error"}
      class="flex flex-col items-start gap-2 text-sm"
    >
      <span class="flex items-start gap-1.5">
        <AlertTriangle size={14} class="mt-[3px] shrink-0 text-destructive" />
        <span class="min-w-0 break-words">{message()}</span>
      </span>
      <Show when={reference()}>
        {(ref) => (
          <span class="text-xs text-muted-foreground select-all">
            {t(msg("Reference"))}: {ref()}
          </span>
        )}
      </Show>
      <span class="flex flex-wrap items-center gap-2">
        {props.children}
        <Show when={!gone() && !denied()}>
          <Show when={props.onRetry}>
            <SecondaryAction onClick={() => props.onRetry?.()}>
              <T>Retry</T>
            </SecondaryAction>
          </Show>
          <Show when={failure().reportable}>
            <SecondaryAction
              onClick={() => sendErrorFeedback(failure(), t, props.where)}
            >
              <T>Send feedback</T>
            </SecondaryAction>
          </Show>
        </Show>
      </span>
    </div>
  )
}
