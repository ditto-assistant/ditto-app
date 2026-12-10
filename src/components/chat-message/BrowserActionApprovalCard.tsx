import { Check, Loader2, MousePointerClick, ShieldAlert, X } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { confirmBrowserAction } from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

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
    "pending" | "running" | "completed" | "cancelled" | "error"
  >("pending")
  const [error, setError] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  const targetLabel = () => {
    const target = props.proposal.dry_run.target
    return target.name || target.text || target.role || "the selected control"
  }
  const outcomeTitle = () =>
    `${actionLabel(props.proposal.action)} ${targetLabel()}`

  const confirm = async () => {
    setState("running")
    setError("")
    try {
      await confirmBrowserAction(props.proposal.confirmationToken)
      setState("completed")
      reportOutcome("approved", outcomeTitle())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Browser action failed")
      setState("error")
    }
  }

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
            <p class="mt-2 text-xs text-muted-foreground">
              Nothing happens until you confirm. CAPTCHA, MFA, and site security
              are never bypassed.
            </p>
            <Show when={error()}>
              <p class="mt-2 text-xs text-destructive" role="alert">
                {error()}
              </p>
            </Show>
            <div class="mt-3 flex items-center gap-2" aria-live="polite">
              <Show
                when={
                  state() === "pending" ||
                  state() === "running" ||
                  state() === "error"
                }
                fallback={
                  <span class="flex items-center gap-1 text-sm text-muted-foreground">
                    <Check size={14} />
                    {state() === "completed" ? (
                      <T>Action completed</T>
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
