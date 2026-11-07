import { Check, Loader2, MousePointerClick, ShieldAlert, X } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { z } from "zod"
import { confirmBrowserAction } from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { getErrorStatus } from "@/types/errors"
import { T } from "@/i18n"

const BrowserTargetSchema = z.object({
  element_id: z.string().optional(),
  selector: z.string().optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  text: z.string().optional(),
})

export const BrowserActionProposalSchema = z.object({
  kind: z.literal("browser_action_proposal"),
  status: z.literal("awaiting_confirmation"),
  confirmationToken: z.string(),
  action: z.string(),
  classification: z.literal("externally_consequential"),
  dry_run: z.object({
    action: z.string(),
    target: BrowserTargetSchema,
    description: z.string(),
  }),
})

export type BrowserActionProposal = z.infer<typeof BrowserActionProposalSchema>

export function parseBrowserActionProposal(
  value: unknown
): BrowserActionProposal | null {
  const result = BrowserActionProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

const actionLabel = (action: string) => action.replaceAll("_", " ")

export const BrowserActionApprovalCard: Component<{
  proposal: BrowserActionProposal
}> = (props) => {
  const [state, setState] = createSignal<
    "pending" | "running" | "completed" | "cancelled" | "failed"
  >("pending")
  const [error, setError] = createSignal("")
  const [failureStatus, setFailureStatus] = createSignal<number>()

  const targetLabel = () => {
    const target = props.proposal.dry_run.target
    return target.name || target.text || target.role || "the selected control"
  }

  const confirm = async () => {
    setState("running")
    setError("")
    setFailureStatus()
    try {
      await confirmBrowserAction(props.proposal.confirmationToken)
      setState("completed")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Browser action failed")
      setFailureStatus(getErrorStatus(cause))
      setState("failed")
    }
  }

  // The confirmation endpoint returns 502 only after it has accepted a
  // one-time proposal and attempted execution. Other failures leave the
  // outcome uncertain, so their copy must not claim that the token was used.
  const executionFailedAfterApproval = () => failureStatus() === 502
  const proposalUnavailable = () => failureStatus() === 410

  return (
    <div class="my-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
      <div class="flex items-start gap-3">
        <ShieldAlert size={18} class="mt-0.5 text-amber-600" />
        <div class="min-w-0 flex-1">
          <p class="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
            <T>Confirm browser action</T>
          </p>
          <p class="mt-1 text-sm">
            Ditto wants to <strong>{actionLabel(props.proposal.action)}</strong>{" "}
            <span class="text-muted-foreground">{targetLabel()}</span>.
          </p>
          <p class="mt-2 text-xs text-muted-foreground">
            Nothing happens until you confirm. CAPTCHA, MFA, and site security
            are never bypassed.
          </p>
          <Show when={state() === "failed"}>
            <div
              class="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"
              role="alert"
            >
              <p class="font-medium text-destructive">
                <T>Browser action could not be completed</T>
              </p>
              <p class="mt-1 text-muted-foreground">
                <Show
                  when={executionFailedAfterApproval()}
                  fallback={
                    <Show
                      when={proposalUnavailable()}
                      fallback={
                        <T>
                          Ditto could not confirm whether this action ran. To
                          avoid repeating a consequential action, this proposal
                          will not be retried.
                        </T>
                      }
                    >
                      <T>
                        This browser-action proposal has expired or was already
                        used, so it cannot be retried.
                      </T>
                    </Show>
                  }
                >
                  <T>
                    Your approval was received, but the browser action failed.
                    This one-time approval cannot be used again.
                  </T>
                </Show>
              </p>
              <p class="mt-1 text-muted-foreground">
                <T>
                  Check the remote browser before asking Ditto to inspect and
                  create a fresh proposal.
                </T>
              </p>
              <details class="mt-2 text-xs text-muted-foreground">
                <summary class="cursor-pointer font-medium">
                  <T>Error details</T>
                </summary>
                <p class="mt-1 break-words font-mono">{error()}</p>
              </details>
            </div>
          </Show>
          <div class="mt-3 flex items-center gap-2" aria-live="polite">
            <Show
              when={state() === "pending" || state() === "running"}
              fallback={
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <Check size={14} />
                  {state() === "completed" ? (
                    <T>Action completed</T>
                  ) : state() === "failed" ? (
                    <T>Action was not retried</T>
                  ) : (
                    <T>Cancelled — nothing changed</T>
                  )}
                </span>
              }
            >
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
                onClick={() => setState("cancelled")}
                disabled={state() === "running"}
              >
                <X size={14} /> <T>Cancel</T>
              </Button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}
