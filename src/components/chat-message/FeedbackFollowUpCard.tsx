import { Check, Loader2, MessageSquareReply, Send, X } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { useSendFeedbackFollowUp } from "@/hooks/useFeedbackReports"
import { msg, T, useT, Var } from "@/i18n"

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

export const FeedbackFollowUpCard: Component<{
  proposal: FeedbackFollowUpProposal
}> = (props) => {
  const t = useT()
  const send = useSendFeedbackFollowUp()
  const [state, setState] = createSignal<
    "pending" | "sending" | "sent" | "cancelled" | "error"
  >("pending")
  const [errorMsg, setErrorMsg] = createSignal("")
  const onSend = async () => {
    setState("sending")
    try {
      await send.mutateAsync({
        reportId: props.proposal.reportId,
        body: props.proposal.body,
      })
      setState("sent")
    } catch (e) {
      setState("error")
      setErrorMsg(
        e instanceof Error ? e.message : t(msg("Failed to send follow-up"))
      )
    }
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
                onClick={() => setState("cancelled")}
                disabled={state() === "sending"}
              >
                <X size={14} /> <T>Dismiss</T>
              </Button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}
