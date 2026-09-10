import { Check, Loader2, Megaphone, Send, X } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import type { FeedbackReportSpec } from "@/api/feedbackReports"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import {
  useCreateFeedbackReport,
  useFeedbackReportByToolCall,
} from "@/hooks/useFeedbackReports"

/**
 * FeedbackApprovalProposalSchema mirrors the backend feedbackProposal emitted
 * by the in-chat file_feedback_for_team tool
 * (pkg/api/v2/chatv2-feedback-tool.go). The tool only DRAFTS the report; this
 * card files it when the user clicks Send (POST .../feedback-reports). This is
 * the user-approval gate: nothing reaches the team without that click.
 */
export const FeedbackReportSpecSchema = z.object({
  category: z.string(),
  title: z.string(),
  summary: z.string(),
  userMessageQuote: z.string().default(""),
  expectedBehavior: z.string().optional(),
  actualBehavior: z.string().optional(),
  impact: z.string().optional(),
  currentModel: z.string().optional(),
  sessionID: z.string().optional(),
  sourceToolCallId: z.string().optional(),
  // The backend serializes *bool as null when unset, and nil Go slices as
  // null, so accept null — otherwise the whole proposal fails to parse and
  // the card silently falls back to the raw JSON tool-result view.
  requestedFollowUp: z.boolean().nullable().optional(),
  reproductionSteps: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  conversationExcerpt: z.array(z.unknown()).nullable().optional(),
  attachmentMetadata: z.array(z.unknown()).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
})

export const FeedbackApprovalProposalSchema = z.object({
  kind: z.literal("feedback_proposal"),
  status: z.string(),
  message: z.string().default(""),
  spec: FeedbackReportSpecSchema,
})

export type FeedbackApprovalProposal = z.infer<
  typeof FeedbackApprovalProposalSchema
>

export function parseFeedbackApprovalProposal(
  value: unknown
): FeedbackApprovalProposal | null {
  const result = FeedbackApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

const CATEGORY_LABELS: Record<string, string> = {
  bug: msg("Bug report"),
  feature: msg("Feature request"),
  improvement: msg("Improvement"),
  other: msg("Feedback"),
}

export const FeedbackApprovalCard: Component<{
  proposal: FeedbackApprovalProposal
  // Stable tool-call id; stamped on Send so a repeat send is a server-side
  // no-op, and used to self-heal the card to its terminal state on reload.
  idempotencyKey?: string
}> = (props) => {
  const t = useT()
  const mutation = useCreateFeedbackReport()
  // Optimistic override for the in-flight click / dismiss; null = derive from
  // the self-heal query.
  const [override, setOverride] = createSignal<
    "sending" | "sent" | "cancelled" | "error" | null
  >(null)
  const [errorMsg, setErrorMsg] = createSignal("")

  const idempotencyKey = () =>
    props.proposal.spec.sourceToolCallId || props.idempotencyKey

  // Self-heal: if this card would show pending but the report was already
  // filed under this tool-call id (e.g. Send clicked before a chat reload),
  // the lookup returns it and we render terminal instead of a fresh Send
  // button. Gated so the fetch fires only when actually needed.
  const healEnabled = () => !!idempotencyKey() && override() === null
  const healed = useFeedbackReportByToolCall(idempotencyKey, healEnabled)

  const state = createMemo<
    "pending" | "sending" | "sent" | "cancelled" | "error"
  >(() => {
    const o = override()
    if (o) return o
    if (!healed.isPending && healed.data) return "sent"
    return "pending"
  })

  const spec = () => props.proposal.spec

  const categoryLabel = () =>
    CATEGORY_LABELS[spec().category] ?? CATEGORY_LABELS.other

  const detailLines = createMemo(() => {
    const s = spec()
    const lines: { label: string; value: string }[] = []
    if (s.expectedBehavior)
      lines.push({ label: msg("Expected"), value: s.expectedBehavior })
    if (s.actualBehavior)
      lines.push({ label: msg("Actual"), value: s.actualBehavior })
    if (s.impact) lines.push({ label: msg("Impact"), value: s.impact })
    return lines
  })

  const onSend = async () => {
    setOverride("sending")
    try {
      await mutation.mutateAsync(spec() as FeedbackReportSpec)
      setOverride("sent")
    } catch (e) {
      setOverride("error")
      setErrorMsg(
        e instanceof Error ? e.message : t(msg("Failed to send feedback"))
      )
    }
  }

  return (
    <div class="my-2 rounded-lg border border-border bg-card p-4">
      <div class="flex items-start gap-3">
        <Megaphone size={18} class="mt-0.5 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class="text-xs text-muted-foreground">
            <T>
              <Var>{t(categoryLabel())}</Var> for the Ditto team
            </T>
          </p>
          <h3 class="font-medium">{spec().title}</h3>
          <p class="mt-1 whitespace-pre-wrap text-sm">{spec().summary}</p>

          <Show when={spec().userMessageQuote}>
            <blockquote class="mt-2 border-l-2 border-border pl-2 text-sm italic text-muted-foreground">
              {spec().userMessageQuote}
            </blockquote>
          </Show>

          <Show when={detailLines().length > 0}>
            <dl class="mt-2 space-y-0.5 text-sm">
              <For each={detailLines()}>
                {(line) => (
                  <div class="flex gap-1.5">
                    <dt class="shrink-0 text-muted-foreground">
                      {t(line.label)}:
                    </dt>
                    <dd class="min-w-0 whitespace-pre-wrap">{line.value}</dd>
                  </div>
                )}
              </For>
            </dl>
          </Show>

          <Show when={spec().reproductionSteps.length > 0}>
            <ol class="mt-2 list-inside list-decimal text-sm text-muted-foreground">
              <For each={spec().reproductionSteps}>
                {(step) => <li>{step}</li>}
              </For>
            </ol>
          </Show>

          <p class="mt-2 text-xs text-muted-foreground">
            <T>Only tapping Approve sends this.</T>
          </p>

          <Show when={state() === "error"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              {errorMsg()}
            </p>
          </Show>

          <div class="mt-3 flex gap-2" aria-live="polite">
            <Show
              when={state() !== "sent" && state() !== "cancelled"}
              fallback={
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <Check size={14} />
                  {state() === "sent" ? (
                    <T>Sent to the Ditto team</T>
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
                      <Send size={14} /> <T>Send to team</T>
                    </>
                  }
                >
                  <Loader2 size={14} class="animate-spin" /> <T>Sending…</T>
                </Show>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setOverride("cancelled")}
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
