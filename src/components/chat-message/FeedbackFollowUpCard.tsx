import { Check, Loader2, MessageSquareReply, Send, X } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import {
  useDismissFeedbackFollowUp,
  useFeedbackFollowUpCardDecision,
  useSendFeedbackFollowUp,
} from "@/hooks/useFeedbackReports"
import { msg, T, useT, Var } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"
import { ProposalStandingApprovalBar } from "./StandingApprovalBar"

/**
 * send_feedback_followup is proposal-only on the backend: the model drafts
 * the follow-up, the user approves it here, and only then does it reach the
 * team (POST .../feedback-reports/{id}/messages).
 */
export const FeedbackFollowUpProposalSchema = z.object({
  kind: z.literal("feedback_followup_proposal"),
  status: z.string(),
  message: z.string().default(""),
  reportId: z.string(),
  ticketLabel: z.string().optional(),
  title: z.string().default(""),
  body: z.string(),
})
export type FeedbackFollowUpProposal = z.infer<
  typeof FeedbackFollowUpProposalSchema
>

export function parseFeedbackFollowUpProposal(
  value: unknown
): FeedbackFollowUpProposal | null {
  const result = FeedbackFollowUpProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

type FollowUpCardState = "pending" | "sending" | "sent" | "cancelled" | "error"

/** The decision already on record for this card, from the stored card. */
function persistedState(status: string): FollowUpCardState | null {
  if (status === "applied") return "sent"
  if (status === "dismissed") return "cancelled"
  return null
}

export const FeedbackFollowUpCard: Component<{
  proposal: FeedbackFollowUpProposal
  /** The send_feedback_followup tool call. It keys the persisted decision
   * and makes Send idempotent on the backend. */
  toolCallId?: string
}> = (props) => {
  const t = useT()
  const send = useSendFeedbackFollowUp()
  const dismiss = useDismissFeedbackFollowUp()
  const sessionDecision = useFeedbackFollowUpCardDecision(
    () => props.toolCallId
  )
  // The in-flight click; null = derive from what is on record.
  const [local, setLocal] = createSignal<FollowUpCardState | null>(null)
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  const outcomeTitle = () => props.proposal.ticketLabel || props.proposal.title
  // A decision is terminal, whichever surface made it: this session's (a
  // remounted card), then the stored card's (a reload, another device).
  const state = (): FollowUpCardState => {
    const decided =
      persistedState(sessionDecision.data ?? "") ??
      persistedState(props.proposal.status)
    if (decided === "sent") return "sent"
    const l = local()
    if (l === "sending" || l === "sent") return l
    return decided ?? l ?? "pending"
  }
  const onSend = async () => {
    if (state() === "sending" || state() === "sent") return
    setLocal("sending")
    try {
      await send.mutate({
        reportId: props.proposal.reportId,
        body: props.proposal.body,
        sourceToolCallId: props.toolCallId,
      })
      setLocal("sent")
      reportOutcome("submitted", outcomeTitle())
    } catch (e) {
      setLocal("error")
      setErrorMsg(
        e instanceof Error ? e.message : t(msg("Failed to send follow-up"))
      )
    }
  }
  const onDismiss = () => {
    setLocal("cancelled")
    const title = outcomeTitle()
    // Dismissing is final the moment it is clicked, so the agent hears it
    // whether or not the stored card could record it.
    const report = () => reportOutcome("dismissed", title)
    void new Promise((resolve) => resolve(dismiss(props.toolCallId))).then(
      report,
      report
    )
  }
  return (
    <div class="my-2 rounded-lg border border-border bg-card p-3">
      <div class="flex items-start gap-2.5">
        <MessageSquareReply
          size={16}
          class="mt-0.5 shrink-0 text-muted-foreground"
        />
        <div class="min-w-0 flex-1">
          <p class="text-xs text-muted-foreground">
            <T>
              Follow-up on{" "}
              <Var>{props.proposal.ticketLabel || props.proposal.title}</Var>
            </T>
          </p>
          <Show when={props.proposal.ticketLabel && props.proposal.title}>
            <p class="truncate text-sm font-medium">{props.proposal.title}</p>
          </Show>
          <p class="mt-1 whitespace-pre-wrap text-sm">{props.proposal.body}</p>
          <Show when={state() === "error"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              {errorMsg()}
            </p>
          </Show>
          <div class="mt-2 flex gap-2" aria-live="polite">
            <Show
              when={state() !== "sent" && state() !== "cancelled"}
              fallback={
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <Check size={14} />
                  {state() === "sent" ? (
                    <T>Follow-up sent to the Ditto team</T>
                  ) : (
                    <T>Dismissed — nothing was sent</T>
                  )}
                </span>
              }
            >
              <Button
                size="sm"
                onClick={onSend}
                disabled={state() === "sending"}
              >
                <Show
                  when={state() === "sending"}
                  fallback={
                    <>
                      <Send size={14} /> <T>Send follow-up</T>
                    </>
                  }
                >
                  <Loader2 size={14} class="animate-spin" /> <T>Sending…</T>
                </Show>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={onDismiss}
                disabled={state() === "sending"}
              >
                <X size={14} /> <T>Dismiss</T>
              </Button>
            </Show>
          </div>
          <ProposalStandingApprovalBar
            eligible={() => state() === "sent"}
            kind="feedback_followup_proposal"
            targetKind="ticket"
            targetValue={() => props.proposal.reportId}
            targetLabel={() =>
              props.proposal.ticketLabel ||
              props.proposal.title ||
              props.proposal.reportId
            }
            actionLabel={() => t(msg("Send feedback follow-up"))}
            appName="Ditto Feedback"
            outbound
          />
        </div>
      </div>
    </div>
  )
}
