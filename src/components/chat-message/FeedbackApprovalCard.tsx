import {
  Check,
  Loader2,
  Megaphone,
  Paperclip,
  Send,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import { z } from "zod"
import {
  FEEDBACK_CATEGORY_LABELS,
  type FeedbackReport,
  type FeedbackReportSpec,
  ticketLabel,
} from "@/api/feedbackReports"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { hasErrorStatus } from "@/types/errors"
import {
  useCreateFeedbackReport,
  useDeleteFeedbackDraft,
  useFeedbackReport,
  useFeedbackReportByToolCall,
  useSubmitFeedbackDraft,
} from "@/hooks/useFeedbackReports"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import { FeedbackReportDialog } from "./FeedbackReportDialog"
import { ProposalStandingApprovalBar } from "./StandingApprovalBar"

/**
 * FeedbackApprovalProposalSchema mirrors the backend feedbackProposal emitted
 * by the in-chat file_feedback_for_team / update_feedback_draft tools
 * (pkg/api/v2/chatv2-feedback-tool.go, chatv2-feedback-lifecycle.go).
 *
 * New proposals carry `draftId`: the report already exists server-side as the
 * user's DRAFT (invisible to the team) and Send submits it. Proposals without a
 * draftId (older backends) create the report on Send. Either way nothing
 * reaches the team without that click — this card is the approval gate.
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

const ProposalAttachmentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  filename: z.string().default(""),
  contentType: z.string().optional(),
  included: z.boolean().default(true),
})

export const FeedbackApprovalProposalSchema = z.object({
  kind: z.literal("feedback_proposal"),
  status: z.string(),
  message: z.string().default(""),
  draftId: z.string().optional(),
  draftRevision: z.number().optional(),
  attachments: z
    .array(ProposalAttachmentSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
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

/** A local view of the proposal so the card renders before the draft loads. */
function reportFromProposal(p: FeedbackApprovalProposal): FeedbackReport {
  const s = p.spec
  return {
    id: p.draftId ?? "",
    userId: "",
    category: s.category,
    status: p.draftId ? "draft" : "draft",
    title: s.title,
    summary: s.summary,
    createdAt: new Date().toISOString(),
    userMessageQuote: s.userMessageQuote,
    expectedBehavior: s.expectedBehavior,
    actualBehavior: s.actualBehavior,
    impact: s.impact,
    requestedFollowUp: s.requestedFollowUp ?? true,
    reproductionSteps: s.reproductionSteps,
    attachments: p.attachments.map((a) => ({ ...a, addedBy: "agent" })),
    engineering: null,
    draftRevision: p.draftRevision,
    ticketNumber: null,
  }
}

type CardState =
  | "pending"
  | "sending"
  | "sent"
  | "cancelled"
  | "superseded"
  | "error"

export const FeedbackApprovalCard: Component<{
  proposal: FeedbackApprovalProposal
  // Stable tool-call id; stamped on Send so a repeat send is a server-side
  // no-op, and used to self-heal the card to its terminal state on reload.
  idempotencyKey?: string
}> = (props) => {
  const t = useT()
  const create = useCreateFeedbackReport()
  const submit = useSubmitFeedbackDraft()
  const discard = useDeleteFeedbackDraft()
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [createdReportId, setCreatedReportId] = createSignal("")
  const [sendError, setSendError] = createSignal<UserFacingError | null>(null)
  const [open, setOpen] = createSignal(false)
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  const idempotencyKey = () =>
    props.proposal.spec.sourceToolCallId || props.idempotencyKey
  const draftId = () => props.proposal.draftId

  // Draft cards render the SERVER state of the draft (a later
  // update_feedback_draft may have changed it) and self-heal to sent/superseded
  // from it. Legacy cards self-heal through the tool-call lookup instead.
  const draft = useFeedbackReport(draftId, () => override() === null)
  const healEnabled = () =>
    !draftId() && !!idempotencyKey() && override() === null
  const healed = useFeedbackReportByToolCall(idempotencyKey, healEnabled)

  // Guarded reads: a pending query must never be dereferenced during render
  // (it would suspend the nearest boundary — see AGENTS.md, Solid Query).
  const draftReport = () => (draft.isSuccess ? draft.data : undefined)
  const healedReport = () => (healed.isSuccess ? healed.data : undefined)

  // The cached draft can be OLDER than this card: update_feedback_draft's card
  // mounts while the previous card's fetch is still inside staleTime, and
  // drafts never poll, so nothing would ever refetch (backend#2908). This
  // card's own revision then wins, and one refetch brings the cache (and the
  // older card, which flips to superseded) up to date.
  const cacheBehindProposal = () => {
    const d = draftReport()
    const revision = props.proposal.draftRevision
    return !!d && revision != null && (d.draftRevision ?? 0) < revision
  }
  createEffect(
    () =>
      draftId() && cacheBehindProposal()
        ? `${draftId()}:${props.proposal.draftRevision}`
        : null,
    (behind) => {
      if (behind) void draft.refetch()
    }
  )

  const report = createMemo<FeedbackReport>(() => {
    const d = draftReport()
    if (draftId() && d && !cacheBehindProposal()) return d
    const h = healedReport()
    if (!draftId() && h) return h
    const fallback = reportFromProposal(props.proposal)
    const id = createdReportId()
    return id && !fallback.id ? { ...fallback, id } : fallback
  })

  const state = createMemo<CardState>(() => {
    const o = override()
    if (o) return o
    if (draftId()) {
      if (
        (draft.isSuccess && draft.data === null) ||
        (draft.isError && hasErrorStatus(draft.error, 404))
      )
        return "cancelled" // discarded elsewhere
      const d = draftReport()
      if (!d) return "pending"
      if (d.status !== "draft") return "sent"
      if (
        props.proposal.draftRevision != null &&
        (d.draftRevision ?? 0) > props.proposal.draftRevision
      )
        return "superseded"
      return "pending"
    }
    if (healedReport()) return "sent"
    return "pending"
  })

  const categoryLabel = () =>
    FEEDBACK_CATEGORY_LABELS[report().category] ??
    FEEDBACK_CATEGORY_LABELS.other
  const includedCount = () =>
    report().attachments.filter((a) => a.included).length

  const onSend = async () => {
    setOverride("sending")
    setSendError(null)
    try {
      if (draftId()) {
        const submitted = await submit.mutate({
          reportId: draftId()!,
          toolCallId: idempotencyKey(),
        })
        if (submitted?.id) setCreatedReportId(submitted.id)
      } else {
        const created = await create.mutate(
          props.proposal.spec as FeedbackReportSpec
        )
        if (created?.id) setCreatedReportId(created.id)
      }
      setOverride("sent")
      setOpen(false)
      reportOutcome("submitted", report().title)
    } catch (e) {
      setOverride("error")
      // Never render the raw error text (AGENTS.md "User-facing errors").
      setSendError(
        toUserFacingError(e, t, { operation: t(msg("Couldn't send feedback")) })
      )
    }
  }
  const onDismiss = () => {
    const title = report().title
    setOverride("cancelled")
    setOpen(false)
    // Dismissing is final the moment it is clicked (nothing was sent), so the
    // agent hears it now.
    reportOutcome("dismissed", title)
    const reportId = draftId()
    if (!reportId) return
    // Deleting the draft is best-effort and must not hold the agent. The
    // executor runs in this click, so a synchronous throw settles the promise
    // instead of escaping.
    void new Promise((resolve) => resolve(discard.mutate({ reportId }))).catch(
      () => undefined
    )
  }

  // Shared by the card and the Review dialog, so a failed Send is explained
  // wherever it was clicked (the dialog covers the card).
  const actions = () => (
    <div class="flex flex-wrap items-center gap-2" aria-live="polite">
      <Show when={state() === "error" && sendError()}>
        {(error) => (
          <p class="w-full text-xs text-destructive" role="alert">
            <span class="font-medium">{error().title}.</span> {error().message}
          </p>
        )}
      </Show>
      <Show
        when={
          state() === "pending" || state() === "sending" || state() === "error"
        }
        fallback={
          <span class="flex items-center gap-1 text-sm text-muted-foreground">
            <Check size={14} />
            <Show when={state() === "sent"}>
              <T>Sent to the Ditto team</T>
              <Show when={ticketLabel(report())}>
                {" "}
                <span class="font-mono">{ticketLabel(report())}</span>
              </Show>
            </Show>
            <Show when={state() === "cancelled"}>
              <T>Dismissed — nothing was sent</T>
            </Show>
            <Show when={state() === "superseded"}>
              <T>Updated — see the newer draft below</T>
            </Show>
          </span>
        }
      >
        <Button size="sm" onClick={onSend} disabled={state() === "sending"}>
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
          onClick={onDismiss}
          disabled={state() === "sending"}
        >
          <X size={14} /> <T>Dismiss</T>
        </Button>
      </Show>
    </div>
  )

  const canCollapse = createMemo(
    () =>
      state() === "sent" || state() === "cancelled" || state() === "superseded"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => draftId() || idempotencyKey() || report().title
  )

  const decidedView = () => (
    <>
      <DecidedApprovalShell
        expanded={collapse.expanded}
        onToggle={collapse.toggle}
        icon={
          <Show
            when={state() !== "cancelled"}
            fallback={
              <X size={16} class="text-muted-foreground" aria-hidden="true" />
            }
          >
            <Check size={16} class="text-muted-foreground" aria-hidden="true" />
          </Show>
        }
        title={report().title}
        footer={
          <ProposalStandingApprovalBar
            eligible={() => state() === "sent" && Boolean(report().id)}
            kind="feedback_proposal"
            targetKind="category"
            targetValue={() => report().category}
            targetLabel={() => t(categoryLabel())}
            actionLabel={() => t(msg("Submit feedback"))}
            appName="Ditto Feedback"
            proofId={() => report().id}
            outbound
          />
        }
        outcome={
          <>
            <Show when={state() === "sent"}>
              <T>Sent to the Ditto team</T>
              <Show when={ticketLabel(report())}>
                {" "}
                <span class="font-mono">{ticketLabel(report())}</span>
              </Show>
            </Show>
            <Show when={state() === "cancelled"}>
              <T>Dismissed — nothing was sent</T>
            </Show>
            <Show when={state() === "superseded"}>
              <T>Updated — see the newer draft below</T>
            </Show>
          </>
        }
      >
        <p class="text-xs text-muted-foreground">
          <T>
            <Var>{t(categoryLabel())}</Var> for the Ditto team
          </T>
        </p>
        <p class="mt-1 text-sm text-muted-foreground">{report().summary}</p>
        <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Show when={report().attachments.length > 0}>
            <span class="inline-flex items-center gap-1">
              <Paperclip size={12} />
              <T>
                <Var>{includedCount()}</Var> of{" "}
                <Var>{report().attachments.length}</Var> attachments
              </T>
            </span>
          </Show>
          <button
            type="button"
            class="underline-offset-2 underline hover:decoration-2"
            onClick={() => setOpen(true)}
            aria-label={
              report().title
                ? `${t(msg("Review feedback draft"))}: ${report().title}`
                : t(msg("Review feedback draft"))
            }
          >
            <T>Review</T>
          </button>
        </div>
      </DecidedApprovalShell>
      <FeedbackReportDialog
        report={report()}
        open={open()}
        onOpenChange={setOpen}
        actions={actions}
      />
    </>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div class="my-2 rounded-lg border border-border bg-card p-3">
        <div class="flex items-start gap-2.5">
          <Megaphone size={16} class="mt-0.5 shrink-0 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <p class="text-xs text-muted-foreground">
              <T>
                <Var>{t(categoryLabel())}</Var> for the Ditto team
              </T>
              <Show when={state() === "pending"}>
                {" · "}
                <T>draft</T>
              </Show>
            </p>
            <button
              type="button"
              class="mt-0.5 block w-full text-left"
              onClick={() => setOpen(true)}
              aria-label={t(msg("Review feedback draft"))}
            >
              <h3 class="truncate font-medium">{report().title}</h3>
              <p class="line-clamp-2 text-sm text-muted-foreground">
                {report().summary}
              </p>
            </button>
            <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <Show when={report().attachments.length > 0}>
                <span class="inline-flex items-center gap-1">
                  <Paperclip size={12} />
                  <T>
                    <Var>{includedCount()}</Var> of{" "}
                    <Var>{report().attachments.length}</Var> attachments
                  </T>
                </span>
              </Show>
              <button
                type="button"
                class="underline-offset-2 underline hover:decoration-2"
                onClick={() => setOpen(true)}
              >
                <T>Review</T>
              </button>
            </div>
            <div class="mt-2">{actions()}</div>
          </div>
        </div>
        <FeedbackReportDialog
          report={report()}
          open={open()}
          onOpenChange={setOpen}
          actions={actions}
        />
      </div>
    </Show>
  )
}
