import { useWaiting } from "@/components/pixel3d/waiting"
import { Check, Loader2, MousePointerClick, ShieldAlert, X } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { confirmBrowserAction } from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import {
  errorPrimaryAction,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import { type BrowserActionProposal } from "./browserActionApprovalCardProtocol"

const actionLabel = (action: string) => action.replaceAll("_", " ")

export const BrowserActionApprovalCard: Component<{
  proposal: BrowserActionProposal
}> = (props) => {
  const [state, setState] = createSignal<
    "pending" | "running" | "completed" | "cancelled" | "failed"
  >("pending")
  const [failure, setFailure] = createSignal<UserFacingError | null>(null)
  const t = useT()
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  const targetLabel = () => {
    const target = props.proposal.dry_run.target
    return target.name || target.text || target.role || "the selected control"
  }
  const outcomeTitle = () =>
    `${actionLabel(props.proposal.action)} ${targetLabel()}`

  const showFailure = (cause: unknown) => {
    const error = toUserFacingError(cause, t, {
      operation: t(msg("Couldn't complete the browser action")),
    })
    // Sign-in and access are checked before the single-use confirmation is
    // redeemed, so only those refusals leave something to confirm again.
    if (error.status === 401 || error.status === 403) {
      setFailure(error)
      setState("pending")
      return
    }
    const expired = error.status === 410
    setFailure({
      ...error,
      message: expired
        ? t(
            msg(
              "This approval expired or was already used. Ask Ditto to propose the action again."
            )
          )
        : t(
            msg(
              "Ditto can't tell whether the action went through. Check the page before you ask for it again."
            )
          ),
      action: undefined,
      retryable: false,
      reportable: !expired && error.status !== undefined,
    })
    setState("failed")
    // No buttons are left, so this is the last chance to resume the agent.
    reportOutcome("unknown", outcomeTitle())
  }

  const confirm = async () => {
    setState("running")
    setFailure(null)
    try {
      await confirmBrowserAction(props.proposal.confirmationToken)
      setState("completed")
      reportOutcome("approved", outcomeTitle())
    } catch (cause) {
      showFailure(cause)
    }
  }

  useWaiting(() => state() === "pending")
  const canCollapse = createMemo(
    () => state() === "completed" || state() === "cancelled"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => props.proposal.confirmationToken
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={
        <Show
          when={state() === "completed"}
          fallback={
            <X size={16} class="text-muted-foreground" aria-hidden="true" />
          }
        >
          <Check size={16} class="text-muted-foreground" aria-hidden="true" />
        </Show>
      }
      title={outcomeTitle()}
      outcome={
        <Show
          when={state() === "completed"}
          fallback={<T>Cancelled — nothing changed</T>}
        >
          <T>Action completed</T>
        </Show>
      }
    >
      <p class="text-sm">
        Ditto wants to <strong>{actionLabel(props.proposal.action)}</strong>{" "}
        <span class="text-muted-foreground">{targetLabel()}</span>.
      </p>
      <p class="mt-2 text-xs text-muted-foreground">
        Nothing happens until you confirm. CAPTCHA, MFA, and site security are
        never bypassed.
      </p>
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div class="not-prose my-2 w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
        <div class="flex min-w-0 items-start gap-3">
          <ShieldAlert size={18} class="mt-0.5 shrink-0 text-amber-600" />
          <div class="min-w-0 flex-1">
            <p class="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
              <T>Confirm browser action</T>
            </p>
            <p class="mt-1 text-sm [overflow-wrap:anywhere]">
              Ditto wants to{" "}
              <strong>{actionLabel(props.proposal.action)}</strong>{" "}
              <span class="text-muted-foreground [overflow-wrap:anywhere]">
                {targetLabel()}
              </span>
              .
            </p>
            <Show when={state() !== "failed"}>
              <p class="mt-2 text-xs text-muted-foreground">
                Nothing happens until you confirm. CAPTCHA, MFA, and site
                security are never bypassed.
              </p>
            </Show>
            <Show when={failure()}>
              {(error) => {
                const action = () =>
                  errorPrimaryAction(error(), t, {
                    where: t(msg("Browser action approval")),
                  })
                return (
                  <div class="mt-2 text-xs" role="alert">
                    <p class="font-medium text-destructive">{error().title}</p>
                    <p class="mt-1 text-muted-foreground">{error().message}</p>
                    <Show when={action()}>
                      {(primary) => (
                        <Button
                          size="sm"
                          variant="outline"
                          class="mt-2"
                          onClick={() => primary().onClick()}
                        >
                          {primary().label}
                        </Button>
                      )}
                    </Show>
                  </div>
                )
              }}
            </Show>
            <div class="mt-3 flex items-center gap-2" aria-live="polite">
              <Show when={state() === "pending" || state() === "running"}>
                <Button
                  size="sm"
                  onClick={confirm}
                  disabled={state() === "running"}
                >
                  <Show
                    when={state() !== "running"}
                    fallback={<Loader2 size={14} class="animate-spin" />}
                  >
                    <MousePointerClick size={14} /> <T>Confirm</T>
                  </Show>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setState("cancelled")
                    reportOutcome("dismissed", outcomeTitle())
                  }}
                  disabled={state() === "running"}
                >
                  <X size={14} /> <T>Cancel</T>
                </Button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
