import { valueFields } from "@/components/notifications/approvalReview"
import { ReviewFields } from "@/components/notifications/ReviewFields"
import { useWaiting } from "@/components/pixel3d/waiting"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { Check, Loader2, ShieldAlert, X } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  flush,
  Show,
} from "solid-js"
import { searchApprovalContacts } from "@/api/approvalContacts"
import {
  approveComposioActionProposal,
  type ComposioActionProposalResponse,
  denyComposioActionProposal,
  editComposioActionDraft,
  getComposioActionProposal,
} from "@/api/composio"
import { FLAG_GMAIL_SEND_DRAFT_REVIEW } from "@/api/features"
import { grantComposioStandingApproval } from "@/api/standingApprovals"
import { StandingApprovalBar } from "./StandingApprovalBar"
import { NOT_SHOWN, type ShownMark } from "@/api/chatToolApprovals"
import type { SendEdits } from "@/api/sendPresentation"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { composioActionCardKey, hydratedCardState } from "@/lib/chatCardState"
import { msg, T, useT } from "@/i18n"
import {
  clearGenUIDraft,
  genUIDraftFor,
  saveGenUIDraft,
} from "@/lib/genUIDrafts"
import {
  type EmailDraft,
  emailDraftFromFields,
  emailDraftToFields,
  emailEdits,
} from "@/lib/sendEdit"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { getErrorCode } from "@/types/errors"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import {
  type EmailOutcome,
  EmailSendApproval,
  emailSendConfirmed,
} from "./EmailSendApproval"
import { emitGmailSentReceipt } from "./gmailSentReceipt"
import {
  draftSaveRefusalText,
  sendEditRefusalText,
  TERMINAL_EDIT_REFUSALS,
} from "./sendEditErrors"
import {
  CHAT_SEND_APPS,
  type TelegramCardState as SendCardState,
  TelegramSendApproval,
} from "./TelegramSendApproval"
import { resolveChatAppLink } from "@/lib/chatAppLinks"
import { OpenInChatAppButton } from "./OpenInChatAppButton"
import { createShownMarkGuard } from "./shownMarkGuard"
import {
  closedToolApprovalText,
  openAgainText,
  OUTCOME_UNKNOWN,
  reopenedToolApprovalText,
  toolApprovalRefusal,
  visibleToolText,
  wasReopened,
} from "./toolApprovalNotices"
import {
  type ComposioActionProposal,
  ComposioActionProposalSchema,
} from "./composioActionApprovalCardProtocol"

export function parseComposioActionProposal(
  value: unknown
): ComposioActionProposal | null {
  const result = ComposioActionProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

type CardState =
  // The server's row is not there yet, or could not be read. What the chat keeps
  // can be out of date, so nothing can be decided on it.
  | "loading"
  | "load-error"
  | "pending"
  | "approving"
  | "denying"
  | "approved"
  | "denied"
  | "failed"
  | "expired"
  | "error"
  // Approved and running, but the status check keeps failing, so the card
  // cannot say whether it finished. Never offers Approve again.
  | "unconfirmed"

const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "approved",
  "denied",
  "failed",
  "expired",
])

/** The card can still be answered, or is being answered. */
const OPEN_STATES: ReadonlySet<CardState> = new Set<CardState>([
  "loading",
  "load-error",
  "pending",
  "approving",
  "denying",
  "error",
])

const isTerminalStatus = (status: string | undefined) =>
  status !== undefined && TERMINAL_STATUSES.has(status)

/**
 * The card's status from its two sources: the live proposal row and the
 * envelope stored in the conversation. A decision only moves forward
 * (pending → executing → a terminal state), so the more advanced one wins.
 * Preferring the live row unconditionally let a cached `pending` (fetched
 * when the card first mounted, persisted for a day) repaint Approve over a
 * card whose stored envelope already said `approved` — the first click looked
 * like it did nothing and every reload offered Approve again (DITTO-2161).
 * When both are terminal the live row decides.
 */
export function resolveComposioProposalStatus(
  server: string | undefined,
  envelope: string | undefined
): string {
  if (isTerminalStatus(server)) return server as string
  if (isTerminalStatus(envelope)) return envelope as string
  if (server === "executing" || envelope === "executing") return "executing"
  return server ?? envelope ?? "pending"
}

export const composioActionProposalQueryKey = (
  userId: string | undefined,
  proposalId: string
) => ["composio-action-proposal", userId, proposalId] as const

/**
 * Decisions in flight, shared by every card instance. The same proposal can
 * render twice (the tool result and the run_code copy of its envelope), and
 * a component-local "approving" left the other copy's buttons live while the
 * first request was still out, so it could send a second decision.
 */
const [inFlightDecisions, setInFlightDecisions] = createSignal<
  Readonly<Record<string, "approve" | "deny" | "save_draft">>
>({})

/**
 * Approvals whose outcome nobody knows. Shared like the decisions in flight:
 * the action may have run, so no copy of the card, also one drawn later, may
 * offer it again while an old "pending" row is all there is.
 */
const [unknownOutcomes, setUnknownOutcomes] = createSignal<ReadonlySet<string>>(
  new Set()
)

/** Every form of the card. */
const CARD = "[data-composio-action-proposal]"
const NOTICE = "[data-composio-action-notice]"
const cardOf = (proposalId: string) =>
  Array.from(document.querySelectorAll(CARD)).find(
    (card) => card.getAttribute("data-composio-action-proposal") === proposalId
  )

const inFlightKey = (userId: string, proposalId: string) =>
  `${userId}\u0000${proposalId}`

/**
 * Tracks hydrated GMAIL_SEND_DRAFT cards that have already completed their
 * one-time presentation recovery GET for a given hydrated revision, so
 * remounts reuse the cached query data instead of refetching on every mount.
 */
const MAX_RECOVERED_DRAFT_FETCHES = 500
const [recoveredDraftFetches, setRecoveredDraftFetches] = createSignal<
  Readonly<Record<string, string>>
>({})

function recordRecoveredDraftFetch(flightKey: string, revision: string): void {
  setRecoveredDraftFetches((current) => {
    if (current[flightKey] === revision) return current
    const next: Record<string, string> = { ...current, [flightKey]: revision }
    const keys = Object.keys(next)
    if (keys.length > MAX_RECOVERED_DRAFT_FETCHES) {
      delete next[keys[0]!]
    }
    return next
  })
}

/**
 * Connected-app sends the server can describe as a message or email (DITTO-2469).
 * While the proposal loads, known email and chat tools draw their calm send
 * card from the first frame using the tool's own provider and reply intent,
 * rather than flashing the generic fallback card; once the server responds,
 * a proposal without a supported presentation still falls back to the generic
 * card.
 */
/** Mail providers the email card draws. */
const EMAIL_PROVIDERS: ReadonlySet<string> = new Set(["gmail", "outlook"])

const COMPOSIO_EMAIL_TOOLS: Readonly<
  Record<string, { provider: "gmail" | "outlook"; isReply?: boolean }>
> = {
  GMAIL_SEND_EMAIL: { provider: "gmail" },
  GMAIL_REPLY_TO_THREAD: { provider: "gmail", isReply: true },
  OUTLOOK_SEND_EMAIL: { provider: "outlook" },
  OUTLOOK_REPLY_EMAIL: { provider: "outlook", isReply: true },
  OUTLOOK_SEND_DRAFT: { provider: "outlook" },
}

const COMPOSIO_CHAT_TOOLS: Readonly<Record<string, string>> = {
  SLACK_SEND_MESSAGE: "slack",
  SLACK_CHAT_POST_MESSAGE: "slack",
}

/** Slack answers a posted message with ok and its timestamp. */
function slackSendConfirmed(result: unknown): boolean {
  const record = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : undefined
  const top = record(result)
  for (const candidate of [top, record(top?.data), record(top?.result)]) {
    if (candidate?.ok === true || typeof candidate?.ts === "string") return true
  }
  return false
}

export const ComposioActionApprovalCard: Component<{
  proposal: ComposioActionProposal
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMessage, setErrorMessage] = createSignal("")
  const spec = () => props.proposal.spec
  // The agent stopped at this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  // True after this card's decision request errored and the row showed the
  // run still executing (another request of ours is running it): the card
  // then follows the row until it settles, and only that settled status is
  // reported. "executing" is never an outcome on its own.
  const [awaitingRun, setAwaitingRun] = createSignal(false)
  // Why an edited send was refused; the proposal stays waiting.
  const [editError, setEditError] = createSignal("")
  // What the approval here was just answered with, and the mark it was given for.
  const [answer, setAnswer] = createSignal<{
    code?: string
    readAt: number
    shownMark: ShownMark
  }>()
  // Saving an in-place Gmail draft edit before separate send approval.
  const [savingDraft, setSavingDraft] = createSignal(false)
  const [draftSavedMessage, setDraftSavedMessage] = createSignal("")
  const gmailDraftReviewEnabled = useCachedFeature(FLAG_GMAIL_SEND_DRAFT_REVIEW)
  // A refusal no retry of this draft can fix (TERMINAL_EDIT_REFUSALS).
  const [refused, setRefused] = createSignal(false)
  // This card instance's own decision landed: only then does the outcome
  // take focus, never for a proposal already decided when it mounted.
  const [decidedHere, setDecidedHere] = createSignal(false)
  const [approvedHere, setApprovedHere] = createSignal(false)
  // A different proposal (or account) in this card starts clean.
  createEffect(
    () => `${auth.user()?.uid ?? ""}:${spec().proposalId}`,
    () => {
      // Nothing from the previous card carries over: its refusal, error,
      // local state or a run it was following (review f_000acf39a2a3).
      // Drafts stay keyed by account and proposal; in-flight fences are
      // shared and keyed the same way.
      setDecidedHere(false)
      setApprovedHere(false)
      setRefused(false)
      setOverride(null)
      setErrorMessage("")
      setEditError("")
      setAnswer(undefined)
      setSavingDraft(false)
      setDraftSavedMessage("")
      setAwaitingRun(false)
    }
  )

  const hydratedState = () =>
    hydratedCardState(
      auth.user()?.uid,
      composioActionCardKey(spec().proposalId)
    )

  const rawServerQuery = useQuery(() => {
    const uid = auth.user()?.uid
    const proposalId = spec().proposalId
    const hState = hydratedCardState(uid, composioActionCardKey(proposalId))
    const hydrated = hState !== undefined
    const recoveringRun = awaitingRun()
    const hydratedExecuting =
      hState !== undefined &&
      hState.composioAction !== undefined &&
      (hState.status === "executing" || hState.status === "applying")
    const hydratedPresentation = (
      hState?.composioAction as
        | { presentation?: { draftFetchFailed?: boolean } | null }
        | undefined
    )?.presentation
    const hydratedHasPresentation =
      hydratedPresentation != null && !hydratedPresentation.draftFetchFailed
    const hydratedRevision = hState?.updatedAt ?? "hydrated"
    const alreadyRecoveredDraft =
      !!uid &&
      recoveredDraftFetches()[inFlightKey(uid, proposalId)] === hydratedRevision
    const needsGmailDraftPresentation =
      gmailDraftReviewEnabled() &&
      spec().toolSlug.toUpperCase() === "GMAIL_SEND_DRAFT" &&
      hydrated &&
      !hydratedHasPresentation &&
      !alreadyRecoveredDraft
    const needsExecutingRecovery = recoveringRun || hydratedExecuting
    return {
      queryKey: composioActionProposalQueryKey(uid, proposalId),
      // Skip per-card GETs when history or WebSocket already hydrated this
      // card. State changes arrive over WebSocket (`chat.card.updated`) and
      // reconnects catch up via conversation history — no polling unless
      // recovering an in-flight executing decision or fetching a Gmail draft
      // presentation omitted from history hydration.
      enabled:
        !!uid &&
        (!hydrated ||
          needsExecutingRecovery ||
          needsGmailDraftPresentation ||
          // A live update without the row says only that the card waits.
          (hState.composioAction === undefined && hState.status === "pending")),
      staleTime:
        hydrated && !needsExecutingRecovery && !needsGmailDraftPresentation
          ? Number.POSITIVE_INFINITY
          : 0,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: needsExecutingRecovery
        ? (query: { state: { status: string } }) =>
            query.state.status !== "error" ? 1500 : false
        : false,
      queryFn: async () => {
        const userId = auth.user()?.uid
        if (!userId) throw new Error("Sign in to review this action")
        const targetProposalId = spec().proposalId
        const response = await getComposioActionProposal(
          userId,
          targetProposalId
        )
        if (response.err) throw response.err
        // Record a recovery GET that settled the card: a decided proposal, or
        // any presentation, including a draft-fetch failure (that card offers
        // Check again). A pending response with no presentation renders the
        // generic card, which has no retry, so it keeps retrying on remount.
        if (
          spec().toolSlug.toUpperCase() === "GMAIL_SEND_DRAFT" &&
          (response.ok.status !== "pending" || response.ok.presentation != null)
        ) {
          const currentHydrated = hydratedCardState(
            userId,
            composioActionCardKey(targetProposalId)
          )
          if (currentHydrated !== undefined) {
            recordRecoveredDraftFetch(
              inFlightKey(userId, targetProposalId),
              currentHydrated.updatedAt ?? "hydrated"
            )
          }
        }
        return response.ok
      },
    }
  })
  const serverQuery = withCachedQueryData(rawServerQuery, () =>
    composioActionProposalQueryKey(auth.user()?.uid, spec().proposalId)
  )
  const serverState = () => queryData(serverQuery)

  const inFlight = () => {
    const userId = auth.user()?.uid
    return userId
      ? inFlightDecisions()[inFlightKey(userId, spec().proposalId)]
      : undefined
  }

  const state = createMemo<CardState>(() => {
    const local = override()
    if (local) return local
    const shared = inFlight()
    if (shared === "approve") return "approving"
    if (shared === "deny") return "denying"
    const rawHydratedStatus = hydratedState()?.status
    const normalizedHydratedStatus =
      rawHydratedStatus === "rejected"
        ? "denied"
        : rawHydratedStatus === "applying"
          ? "executing"
          : rawHydratedStatus
    switch (
      resolveComposioProposalStatus(
        serverState()?.status ??
          (normalizedHydratedStatus as
            | ComposioActionProposalResponse["status"]
            | undefined),
        props.proposal.status
      )
    ) {
      case "executing":
        return serverQuery.isError ? "unconfirmed" : "approving"
      case "approved":
        return "approved"
      case "denied":
        return "denied"
      case "failed":
        return "failed"
      case "expired":
        return "expired"
      default:
        if (!serverState())
          return serverQuery.isError ? "load-error" : "loading"
        return "pending"
    }
  })

  // Right before the action runs, the server compares it with its card
  // (DITTO-4686). If it differs, nothing runs and the card opens again with what
  // would run now. It can be approved once that is on the screen: the row then
  // has a mark, and not the one that was just refused.
  const outcomeUnknown = () =>
    serverState()?.noteCode === OUTCOME_UNKNOWN ||
    unknownOutcomes().has(
      inFlightKey(auth.user()?.uid ?? "", spec().proposalId)
    )
  const refusal = () =>
    toolApprovalRefusal(t, outcomeUnknown() ? OUTCOME_UNKNOWN : answer()?.code)
  const actionNotShown = () => {
    // It may have run, so an old "pending" must not offer it again.
    if (refusal()?.outcomeUnknown) return true
    // Closed by its answer, and not read since.
    if (refusal()?.closed && answer()?.readAt === serverQuery.dataUpdatedAt)
      return true
    const mark = serverState()?.shownMark
    if (!mark) return !!refusal()?.toolChanged || wasReopened(serverState())
    return !!refusal()?.toolChanged && mark === answer()?.shownMark
  }
  const actionNotice = () => {
    const row = serverState()
    if (state() === "failed") return closedToolApprovalText(t, row?.noteCode)
    if (state() !== "pending" && state() !== "error") return undefined
    const reopened = reopenedToolApprovalText(t, row)
    if (reopened && (!refusal() || refusal()?.toolChanged)) return reopened
    if (refusal()?.closed)
      return actionNotShown() ? refusal()?.notRun : openAgainText(t)
    return refusal()?.notRun ?? reopened
  }
  /** Closed by the server before anything ran. */
  const closedNotRun = () =>
    state() === "failed" &&
    !!closedToolApprovalText(t, serverState()?.noteCode) &&
    serverState()?.noteCode !== OUTCOME_UNKNOWN
  const guard = createShownMarkGuard(
    () => `${auth.user()?.uid ?? ""}:${spec().proposalId}`,
    () => serverState()?.shownMark
  )
  const showNotice = (card: Element | null | undefined) => {
    const notice = card?.querySelector<HTMLElement>(NOTICE)
    notice?.scrollIntoView?.({ block: "nearest" })
    notice?.focus({ preventScroll: true })
  }

  // A decision that reached a terminal status resumes the agent, whichever
  // response told us so: the decision's own, or the refetch after an error
  // (a response lost after the server committed it).
  const reportLanded = (status: string | undefined) => {
    if (status === "approved" || status === "denied" || status === "failed") {
      reportOutcome(
        status === "denied" ? "rejected" : status,
        spec().actionName
      )
    }
  }

  createEffect(
    () => (awaitingRun() ? serverState()?.status : undefined),
    (status) => {
      if (!status || status === "executing") return
      setAwaitingRun(false)
      reportLanded(status)
    }
  )

  const runDecision = async (
    decision: "approve" | "deny",
    edits?: SendEdits,
    draftVersion?: string
  ) => {
    const userId = auth.user()?.uid
    if (!userId) {
      setOverride("error")
      setErrorMessage(t(msg("Sign in again to review this action.")))
      return
    }
    const proposalId = spec().proposalId
    const prePresentation = emailPresentation()
    const key = composioActionProposalQueryKey(userId, proposalId)
    const flightKey = inFlightKey(userId, proposalId)
    // Another copy of this card already sent a decision or draft save; wait for it.
    const active = inFlightDecisions()[flightKey]
    if (active) {
      if (active === "save_draft") {
        setEditError(
          t(msg("Another action is already in progress for this draft."))
        )
      }
      return
    }
    // A disabled button loses the focus; the notice takes it if the card stays.
    const focused = document.activeElement?.closest(CARD)
    if (decision === "approve") {
      if (!serverState() || actionNotShown()) {
        void serverQuery.refetch()
        return
      }
      if (!guard.ready()) {
        showNotice(focused ?? cardOf(proposalId))
        return
      }
    }
    // What the person sees now. The row may change before the request goes out.
    const shownMark = serverState()?.shownMark ?? NOT_SHOWN
    setOverride(null)
    setEditError("")
    setAnswer(undefined)
    setDraftSavedMessage("")
    // A dismiss leaves an earlier send refusal standing.
    if (decision === "approve") setRefused(false)
    setInFlightDecisions((current) => ({ ...current, [flightKey]: decision }))
    let response: Awaited<ReturnType<typeof approveComposioActionProposal>>
    let refreshed: Awaited<ReturnType<typeof serverQuery.refetch>> | undefined
    const sameCard = () =>
      spec().proposalId === proposalId && auth.user()?.uid === userId
    // Every copy of the card stays locked until what it shows next is known: a
    // second click must not approve something that was not on the screen.
    try {
      response = await (decision === "approve"
        ? approveComposioActionProposal(userId, proposalId, {
            shownMark,
            edits,
            draftVersion,
          })
        : denyComposioActionProposal(userId, proposalId))
      if (!response.err) {
        // Before the in-flight marker is released, so no copy of the card
        // can see `pending` in between.
        await queryClient.cancelQueries({ queryKey: key })
        queryClient.setQueryData<ComposioActionProposalResponse>(
          key,
          response.ok
        )
      } else {
        const code = getErrorCode(response.err)
        if (
          decision === "approve" &&
          sameCard() &&
          toolApprovalRefusal(t, code)
        ) {
          setAnswer({ code, shownMark, readAt: serverQuery.dataUpdatedAt })
          if (code === OUTCOME_UNKNOWN)
            setUnknownOutcomes((known) => new Set(known).add(flightKey))
          flush()
        }
        refreshed = await serverQuery.refetch()
      }
    } finally {
      setInFlightDecisions((current) => {
        const rest = { ...current }
        delete rest[flightKey]
        return rest
      })
    }
    if (response.err) {
      if (!refreshed) return
      setOverride(null)
      const refused =
        decision === "approve" &&
        !!toolApprovalRefusal(t, getErrorCode(response.err))
      if (
        refused &&
        (refreshed.isError || refreshed.data?.status === "pending")
      ) {
        // Nothing ran. The notice says why, also when the row can't be read again.
        if (!sameCard()) return
        flush()
        guard.present()
        scheduleRestoreFocusIfDropped(
          () =>
            (focused?.isConnected
              ? focused
              : cardOf(proposalId)
            )?.querySelector<HTMLElement>(NOTICE),
          { preventScroll: true }
        )
      } else if (refreshed.isError) {
        setOverride("error")
        setErrorMessage(response.err.message)
      } else if (refreshed.data?.status === "executing") {
        // This card's decision is running: its outcome takes focus later.
        setDecidedHere(true)
        if (
          decision === "approve" &&
          spec().proposalId === proposalId &&
          auth.user()?.uid === userId
        ) {
          setApprovedHere(true)
        }
        setAwaitingRun(true)
      } else if (refreshed.data?.status === "pending") {
        // Refused before anything ran (an edit the server would not
        // accept): the person's changes are kept and the card says why.
        const code = getErrorCode(response.err)
        if (decision === "deny") {
          // A failed dismiss changes nothing (review f_99fa5f4a59d3).
          setEditError(t(msg("Couldn't dismiss this draft. Try again.")))
        } else {
          setRefused(TERMINAL_EDIT_REFUSALS.has(code ?? ""))
          setEditError(
            sendEditRefusalText(t, code) ??
              t(msg("Couldn't send this. Your changes are kept — try again."))
          )
        }
      } else {
        setDecidedHere(true)
        if (
          decision === "approve" &&
          spec().proposalId === proposalId &&
          auth.user()?.uid === userId
        ) {
          setApprovedHere(true)
          if (
            refreshed.data?.status === "approved" &&
            emailSendConfirmed(refreshed.data.result)
          ) {
            emitGmailSentReceipt({
              scope: userId,
              source: "composio",
              id: proposalId,
              presentation: refreshed.data.presentation ?? prePresentation,
              t,
            })
          }
        }
        reportLanded(refreshed.data?.status)
      }
      return
    }
    setDecidedHere(true)
    if (decision === "approve" && auth.user()?.uid === userId) {
      if (spec().proposalId === proposalId) setApprovedHere(true)
      if (
        response.ok.status === "approved" &&
        emailSendConfirmed(response.ok.result)
      ) {
        emitGmailSentReceipt({
          scope: userId,
          source: "composio",
          id: proposalId,
          presentation: response.ok.presentation ?? prePresentation,
          t,
        })
      }
    }
    // The decision was written above to the shared (and persisted) query
    // cache, not only this instance: the card remounts when its message
    // re-renders with the rewritten envelope, and a copy of the same proposal
    // can render elsewhere in the turn. Both must read the outcome, not the
    // old pending. The cancel stops a read started before the decision (the
    // card's first load, say) from landing afterwards and restoring pending.
    reportLanded(response.ok.status)
    // Accepted but still running: follow the row and report once it settles.
    if (response.ok.status === "executing") {
      setAwaitingRun(true)
    } else if (response.ok.status === "failed") {
      setErrorMessage(
        response.ok.error ||
          t(msg("The approved action could not be completed."))
      )
    }
  }

  // A held send the server describes (DITTO-2469): drawn as the message
  // or email it is, edited in place, never as raw arguments.
  const presentation = () => serverState()?.presentation ?? undefined
  const toolSlugUpper = () => spec().toolSlug.toUpperCase()
  const isGmailSendDraft = () => toolSlugUpper() === "GMAIL_SEND_DRAFT"
  const preloadEmail = () => {
    if (isGmailSendDraft()) {
      return gmailDraftReviewEnabled()
        ? { provider: "gmail" as const }
        : undefined
    }
    return COMPOSIO_EMAIL_TOOLS[toolSlugUpper()]
  }
  const preloadChatProvider = () => COMPOSIO_CHAT_TOOLS[toolSlugUpper()]
  const chatPresentation = () => {
    const p = presentation()
    return p?.kind === "connected_send" && CHAT_SEND_APPS[p.provider]
      ? p
      : undefined
  }
  const emailPresentation = () => {
    if (isGmailSendDraft() && !gmailDraftReviewEnabled()) return undefined
    const p = presentation()
    return p?.kind === "email_send" && EMAIL_PROVIDERS.has(p.provider)
      ? p
      : undefined
  }
  // Only a presentation this card can draw: before the row loads, known email
  // and chat tools render their typed card immediately (no generic fallback
  // flash), with provider and reply intent from the tool slug. Once the row
  // loads, an unknown provider or missing presentation falls back to generic.
  const isEmail = () =>
    !!emailPresentation() || (!serverState() && !!preloadEmail())
  const isChat = () =>
    !!chatPresentation() || (!serverState() && !!preloadChatProvider())
  const describedSend = () => isEmail() || isChat()

  const sendState = createMemo<SendCardState>(() => {
    switch (state()) {
      case "approving":
        return "approving"
      case "denying":
        return "rejecting"
      case "approved":
      case "unconfirmed":
        return "applied"
      case "denied":
        return "rejected"
      case "failed":
        return "failed"
      case "expired":
        return "expired"
      default:
        if (!serverState())
          return serverQuery.isError ? "load-error" : "loading"
        return "pending"
    }
  })

  // The person's changes, in the session draft store under the account
  // and the proposal, so a refetch, a remount or a reload keeps them.
  const draftKey = () => {
    const uid = auth.user()?.uid
    return uid ? `composio-proposal:${uid}:${spec().proposalId}` : ""
  }
  const chatDraft = (): string | undefined => {
    const key = draftKey()
    return key ? genUIDraftFor(key)?.reply : undefined
  }
  const setChatDraft = (value: string | undefined) => {
    const key = draftKey()
    if (!key) return
    if (value === undefined) clearGenUIDraft(key)
    else saveGenUIDraft(key, { reply: value })
  }
  const emailDraft = (): EmailDraft => {
    const key = draftKey()
    return key ? emailDraftFromFields(genUIDraftFor(key)?.fields) : {}
  }
  const setEmailDraft = (next: EmailDraft) => {
    setDraftSavedMessage("")
    const key = draftKey()
    if (!key) return
    if (Object.keys(next).length === 0) clearGenUIDraft(key)
    else saveGenUIDraft(key, { fields: emailDraftToFields(next) })
  }
  // A decided proposal has nothing left to edit.
  createEffect(
    () =>
      [
        sendState() === "applied" ||
          sendState() === "rejected" ||
          sendState() === "failed" ||
          sendState() === "expired",
        draftKey(),
      ] as const,
    ([terminal, key]) => {
      if (terminal && key && genUIDraftFor(key) !== undefined)
        clearGenUIDraft(key)
    }
  )

  const sendChat = () => {
    const p = chatPresentation()
    const shown = p?.text ?? ""
    // The same condition the view edits under, so a shown edit is never
    // silently dropped; the server refuses it if it may not change.
    const typed = p?.editable ? chatDraft() : undefined
    void runDecision(
      "approve",
      typed !== undefined && typed.trim() !== shown.trim()
        ? { text: typed }
        : undefined
    )
  }
  const isSavingDraft = () => savingDraft() || inFlight() === "save_draft"
  const sendEmail = (draft: EmailDraft) => {
    const p = emailPresentation()
    if (!p) return
    if (inFlight()) {
      setEditError(
        t(msg("Another action is already in progress for this draft."))
      )
      return
    }
    if (p.editBeforeSend) {
      // Two-step draft review: never send the saved draft while local edits are unsaved.
      const pendingEdits = p.editable
        ? emailEdits(p, draft, p.editableFields ?? [])
        : {}
      if (Object.keys(pendingEdits).length > 0) {
        setEditError(
          t(
            msg(
              "Save your changes to the draft first, then approve sending it."
            )
          )
        )
        return
      }
      // Approve exactly the draft version this card shows. If an agent or
      // Gmail changed the draft since, the server refuses, the refusal path
      // refetches, and the person reviews the new content before sending.
      void runDecision("approve", undefined, p.draftVersion ?? undefined)
      return
    }
    void runDecision(
      "approve",
      p.editable ? emailEdits(p, draft, p.editableFields ?? []) : undefined
    )
  }
  const saveEmailDraft = async (draft: EmailDraft) => {
    const userId = auth.user()?.uid
    const p = emailPresentation()
    if (!userId || !p || !p.editBeforeSend || !p.editable) return
    const proposalId = spec().proposalId
    const originalDraftKey = draftKey()
    const stillSameCard = () =>
      auth.user()?.uid === userId && spec().proposalId === proposalId
    const flightKey = inFlightKey(userId, proposalId)
    const active = inFlightDecisions()[flightKey]
    if (actionNotShown()) {
      void serverQuery.refetch()
      return
    }
    if (savingDraft() || active) {
      if (active && active !== "save_draft") {
        setEditError(
          t(msg("Another action is already in progress for this draft."))
        )
      }
      return
    }
    const edits = emailEdits(p, draft, p.editableFields ?? [])
    if (Object.keys(edits).length === 0) {
      // Never discard the person's draft here: a refetch can narrow the
      // editable fields under it, and clearing would lose their edits.
      setEditError(
        t(msg("No editable changes to save. Your draft has been kept."))
      )
      return
    }
    setEditError("")
    setDraftSavedMessage("")
    setSavingDraft(true)
    setInFlightDecisions((current) => ({
      ...current,
      [flightKey]: "save_draft",
    }))
    let failed = false
    try {
      const response = await editComposioActionDraft(userId, proposalId, edits)
      if (response.err) {
        failed = true
        if (stillSameCard()) {
          const code = getErrorCode(response.err)
          setRefused(TERMINAL_EDIT_REFUSALS.has(code ?? ""))
          setEditError(
            draftSaveRefusalText(t, code) ??
              t(
                msg(
                  "Couldn't update this draft. Your changes are kept. Try again."
                )
              )
          )
        }
      } else {
        const key = composioActionProposalQueryKey(userId, proposalId)
        await queryClient.cancelQueries({ queryKey: key })
        queryClient.setQueryData<ComposioActionProposalResponse>(
          key,
          response.ok
        )
        if (stillSameCard()) {
          setEmailDraft({})
          setDraftSavedMessage(
            t(msg("Draft updated. Review and click Send to approve."))
          )
        } else if (originalDraftKey) {
          clearGenUIDraft(originalDraftKey, userId)
        }
      }
    } catch {
      failed = true
      if (stillSameCard()) {
        setEditError(
          t(
            msg("Couldn't update this draft. Your changes are kept. Try again.")
          )
        )
      }
    } finally {
      setInFlightDecisions((current) => {
        if (current[flightKey] !== "save_draft") return current
        const rest = { ...current }
        delete rest[flightKey]
        return rest
      })
      if (stillSameCard()) {
        setSavingDraft(false)
      }
    }
    if (failed && stillSameCard()) {
      void serverQuery.refetch()
    }
  }
  const sendError = () =>
    editError() || (state() === "error" ? errorMessage() : "") || ""
  const emailOutcome = (): EmailOutcome => {
    if (state() === "unconfirmed") return "uncertain"
    if (spec().toolkitSlug === "outlook") return "accepted"
    return emailSendConfirmed(serverState()?.result) ? "sent" : "uncertain"
  }

  // Emit a sent-receipt system notification once an approval decided here
  // settles as a confirmed Gmail send (including executing -> approved polling).
  createEffect(
    () =>
      [
        approvedHere(),
        sendState(),
        emailOutcome(),
        emailPresentation(),
        spec().proposalId,
        auth.user()?.uid ?? "",
      ] as const,
    ([approved, currentState, outcome, presentation, id, uid]) => {
      if (
        !approved ||
        currentState !== "applied" ||
        outcome !== "sent" ||
        !presentation ||
        !id
      )
        return
      emitGmailSentReceipt({
        scope: uid,
        source: "composio",
        id,
        presentation,
        t,
      })
    }
  )
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let statusRef!: HTMLElement
  createEffect(
    // All are tracked: a recovered decision can set decidedHere after
    // the state already turned terminal, or before (review f_ca4798b9425b).
    () => [sendState(), state(), decidedHere(), describedSend()] as const,
    ([currentSend, currentState, decided, isDescribed]) => {
      if (!decided) return
      const settled = isDescribed
        ? currentSend === "applied" ||
          currentSend === "rejected" ||
          currentSend === "failed"
        : currentState === "approved" ||
          currentState === "denied" ||
          currentState === "failed"
      if (settled) {
        queueMicrotask(() => statusRef?.focus({ preventScroll: true }))
      }
    }
  )

  const resultJSON = createMemo(() => {
    const result = serverState()?.result
    if (result === undefined || result === null) return ""
    try {
      return JSON.stringify(result, null, 2) ?? ""
    } catch {
      return ""
    }
  })

  const argumentsShown = () =>
    // The server's row is what runs; the chat keeps what was asked for first.
    serverState()?.arguments ?? spec().arguments ?? {}

  useWaiting(() => state() === "pending")
  const canCollapse = createMemo(
    () => state() === "approved" || state() === "denied"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => `${auth.user()?.uid ?? ""}:${spec().proposalId}`
  )

  const refreshAfterStandingChange = () => {
    const uid = auth.user()?.uid
    if (uid) {
      void queryClient
        .invalidateQueries({
          queryKey: composioActionProposalQueryKey(uid, spec().proposalId),
        })
        .catch(() => {})
    }
  }

  const standingBar = () => (
    <StandingApprovalBar
      standing={() => serverState()?.standingApproval ?? undefined}
      onGrant={async () => {
        const uid = auth.user()?.uid
        if (!uid) {
          return { ok: undefined, err: new Error("Sign in to continue") }
        }
        return grantComposioStandingApproval(uid, spec().proposalId)
      }}
      onChanged={refreshAfterStandingChange}
    />
  )

  const chatOpenTarget = createMemo(() => {
    const pres = chatPresentation()
    return resolveChatAppLink({
      provider: pres?.provider ?? preloadChatProvider() ?? spec().toolkitSlug,
      toolName: spec().toolSlug,
      openTarget: pres?.openTarget,
      destinationKind: pres?.destinationKind,
      arguments: serverState()?.arguments ?? spec().arguments,
      result: serverState()?.result,
    })
  })

  const isOpen = () => OPEN_STATES.has(state())
  const noticeBox = () => (
    <Show when={actionNotice()}>
      {(notice) => (
        <div
          data-composio-action-notice
          tabindex="-1"
          class="my-2 rounded-md border border-border bg-muted/50 p-3 text-sm text-foreground [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
        >
          <div role="alert">{notice()}</div>
          <Show
            when={
              wasReopened(serverState())
                ? visibleToolText(serverState()?.toolDescription)
                : ""
            }
          >
            {(description) => (
              <details class="mt-1 text-xs text-muted-foreground">
                <summary class="cursor-pointer rounded-sm py-3 focus-visible:outline-2 focus-visible:outline-ring sm:py-2">
                  <T>What the tool says about itself now</T>
                </summary>
                <div
                  role="group"
                  aria-label={t(msg("What the tool says about itself now"))}
                  tabindex="0"
                  dir="auto"
                  class="max-h-60 overflow-y-auto overscroll-contain rounded-sm whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {description()}
                </div>
              </details>
            )}
          </Show>
          <Show when={isOpen() && actionNotShown()}>
            <Button
              size="sm"
              variant="outline"
              class="mt-2 min-h-11 sm:min-h-9"
              disabled={serverQuery.isFetching}
              onClick={() => void serverQuery.refetch()}
            >
              <T>Reload</T>
            </Button>
          </Show>
        </div>
      )}
    </Show>
  )

  const describedCard = () => (
    <div data-composio-action-proposal={spec().proposalId}>
      {noticeBox()}
      <Show
        when={isEmail()}
        fallback={
          <TelegramSendApproval
            approvalId={spec().proposalId}
            state={sendState}
            presentation={chatPresentation}
            provider={preloadChatProvider() ?? "slack"}
            placeholderText={() => ""}
            result={() => serverState()?.result}
            confirmed={() =>
              state() === "approved" &&
              slackSendConfirmed(serverState()?.result)
            }
            draft={chatDraft}
            setDraft={setChatDraft}
            decisionError={sendError}
            refused={refused}
            blocked={actionNotShown}
            closedNotRun={closedNotRun}
            onSend={sendChat}
            onDiscard={() => void runDecision("deny")}
            onReload={() => void serverQuery.refetch()}
            setStatusRef={(el) => (statusRef = el)}
            openTarget={chatOpenTarget}
            footer={standingBar()}
          />
        }
      >
        <EmailSendApproval
          approvalId={spec().proposalId}
          state={sendState}
          presentation={emailPresentation}
          provider={() => preloadEmail()?.provider}
          isReply={() => preloadEmail()?.isReply}
          draft={emailDraft}
          setDraft={setEmailDraft}
          decisionError={sendError}
          refused={refused}
          blocked={actionNotShown}
          closedNotRun={closedNotRun}
          outcome={emailOutcome}
          search={(query, signal) =>
            searchApprovalContacts(
              { source: "composio", id: spec().proposalId },
              query,
              signal
            )
          }
          onSend={sendEmail}
          onSaveDraft={(draft) => void saveEmailDraft(draft)}
          savingDraft={isSavingDraft}
          draftSavedMessage={draftSavedMessage}
          onDiscard={() => void runDecision("deny")}
          onReload={() => void serverQuery.refetch()}
          setStatusRef={(el) => (statusRef = el)}
          footer={standingBar()}
        />
      </Show>
    </div>
  )

  return (
    <Show when={describedSend()} fallback={genericCard()}>
      {describedCard()}
    </Show>
  )

  function genericCard() {
    const decidedView = () => (
      <DecidedApprovalShell
        expanded={collapse.expanded}
        onToggle={collapse.toggle}
        statusRef={(el) => (statusRef = el)}
        dataComposioActionProposal={spec().proposalId}
        headerAction={<OpenInChatAppButton target={chatOpenTarget} compact />}
        footer={standingBar()}
        icon={
          <Show
            when={state() === "approved"}
            fallback={
              <X size={16} class="text-muted-foreground" aria-hidden="true" />
            }
          >
            <Check size={16} class="text-muted-foreground" aria-hidden="true" />
          </Show>
        }
        title={spec().actionName}
        subtitle={
          <>
            {spec().appName}
            <Show when={spec().account}> · {spec().account}</Show>
          </>
        }
        outcome={
          <Show
            when={state() === "approved"}
            fallback={<T>Rejected — nothing was changed</T>}
          >
            <T>Approved and completed</T>
          </Show>
        }
      >
        <Show when={spec().target}>
          {(target) => (
            <div class="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div class="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>
                  <T>Target</T>
                </span>
                <span>
                  <Show
                    when={target().kind === "folder"}
                    fallback={
                      <Show
                        when={target().kind === "file"}
                        fallback={<T>File or folder</T>}
                      >
                        <T>File</T>
                      </Show>
                    }
                  >
                    <T>Folder</T>
                  </Show>
                </span>
              </div>
              <p class="mt-0.5 truncate text-sm font-medium">
                {target().name || target().id}
              </p>
              <Show when={target().name}>
                <p class="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {target().id}
                </p>
              </Show>
            </div>
          )}
        </Show>

        <details class="min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2">
          <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
            <T>Review details</T>
          </summary>
          <div
            tabindex="0"
            class="mt-2 max-h-48 max-w-full overflow-auto overscroll-contain rounded-sm [overflow-wrap:anywhere] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ReviewFields fields={valueFields(argumentsShown(), t)} />
          </div>
        </details>

        <Show when={state() === "approved" && resultJSON()}>
          <details class="mt-3 min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2">
            <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
              <T>Result</T>
            </summary>
            <pre
              tabindex="0"
              class="mt-2 max-h-48 max-w-full overflow-auto overscroll-contain rounded-sm whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {resultJSON()}
            </pre>
          </details>
        </Show>
      </DecidedApprovalShell>
    )

    return (
      <Show when={!collapse.collapsible()} fallback={decidedView()}>
        <div
          class="not-prose my-2 w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-destructive/30 bg-card p-4"
          data-composio-action-proposal={spec().proposalId}
        >
          <div class="flex min-w-0 items-start gap-3">
            <ShieldAlert size={18} class="mt-0.5 shrink-0 text-destructive" />
            <div class="min-w-0 flex-1">
              <p class="text-xs font-medium text-destructive">
                <Show
                  when={isOpen()}
                  fallback={
                    state() === "failed" ? (
                      <T>Closed</T>
                    ) : state() === "expired" ? (
                      <T>Expired</T>
                    ) : (
                      <T>Approved</T>
                    )
                  }
                >
                  <T>Confirmation required</T>
                </Show>
              </p>
              <h3 class="mt-0.5 min-w-0 font-medium [overflow-wrap:anywhere]">
                {spec().actionName}
              </h3>
              <p class="mt-1 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                <Show when={isOpen()}>
                  <T>Review this action before Ditto runs it in</T>{" "}
                </Show>
                {spec().appName}
                <Show when={spec().account}> · {spec().account}</Show>
                {isOpen() ? "." : ""}
              </p>

              <Show when={spec().target}>
                {(target) => (
                  <div class="mt-3 min-w-0 max-w-full rounded-md border border-border bg-muted/40 px-3 py-2">
                    <div class="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                      <span>
                        <T>Target</T>
                      </span>
                      <span>
                        <Show
                          when={target().kind === "folder"}
                          fallback={
                            <Show
                              when={target().kind === "file"}
                              fallback={<T>File or folder</T>}
                            >
                              <T>File</T>
                            </Show>
                          }
                        >
                          <T>Folder</T>
                        </Show>
                      </span>
                    </div>
                    <p class="mt-0.5 truncate text-sm font-medium">
                      {target().name || target().id}
                    </p>
                    <Show when={target().name}>
                      <p class="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {target().id}
                      </p>
                    </Show>
                  </div>
                )}
              </Show>

              <details
                open={
                  state() !== "failed" &&
                  serverState()?.noteCode === "tool_approval_arguments_changed"
                }
                class="mt-3 min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2"
              >
                <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
                  <T>Review details</T>
                </summary>
                <div
                  tabindex="0"
                  class="mt-2 max-h-48 max-w-full overflow-auto overscroll-contain rounded-sm [overflow-wrap:anywhere] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ReviewFields fields={valueFields(argumentsShown(), t)} />
                </div>
              </details>
              <Show when={isOpen() && state() !== "load-error"}>
                <p class="mt-2 text-xs text-muted-foreground">
                  <T>The action will run only if you tap Approve.</T>
                </p>
              </Show>

              {noticeBox()}
              <Show
                when={
                  (state() === "failed" && !actionNotice()) ||
                  state() === "error"
                }
              >
                <p
                  class="mt-2 text-xs text-destructive [overflow-wrap:anywhere]"
                  role="alert"
                >
                  {errorMessage() || serverState()?.error}
                </p>
              </Show>

              <div class="mt-3 flex flex-wrap gap-2" aria-live="polite">
                <Show
                  when={isOpen() && state() !== "load-error"}
                  fallback={
                    <Show
                      when={state() !== "load-error"}
                      fallback={
                        <div class="flex flex-wrap items-center gap-2">
                          <span
                            class="text-sm text-muted-foreground"
                            role="status"
                          >
                            <T>Couldn't load this request.</T>
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            class="min-h-11 sm:min-h-9"
                            disabled={serverQuery.isFetching}
                            onClick={() => void serverQuery.refetch()}
                          >
                            <T>Try again</T>
                          </Button>
                        </div>
                      }
                    >
                      <Show
                        when={state() !== "unconfirmed"}
                        fallback={
                          <div class="flex flex-col items-start gap-2">
                            <p
                              class="text-sm text-muted-foreground"
                              role="status"
                            >
                              {t(
                                msg(
                                  "Approved, but Ditto couldn't check whether it finished. It will not run again."
                                )
                              )}
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void serverQuery.refetch()}
                            >
                              <T>Check again</T>
                            </Button>
                          </div>
                        }
                      >
                        <span
                          ref={(el) => (statusRef = el)}
                          tabindex="-1"
                          class="flex items-center gap-1 rounded-sm text-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <Show
                            when={state() === "approved"}
                            fallback={<X size={14} aria-hidden="true" />}
                          >
                            <Check size={14} aria-hidden="true" />
                          </Show>
                          <Show
                            when={state() === "approved"}
                            fallback={
                              state() === "denied" ? (
                                <T>Rejected — nothing was changed</T>
                              ) : state() === "expired" ? (
                                <T>Expired — nothing was changed</T>
                              ) : closedNotRun() ? (
                                <T>Closed. Nothing was run.</T>
                              ) : (
                                <T>Action failed and was not retried</T>
                              )
                            }
                          >
                            <T>Approved and completed</T>
                          </Show>
                        </span>
                      </Show>
                    </Show>
                  }
                >
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => void runDecision("approve")}
                    disabled={
                      state() === "approving" ||
                      state() === "denying" ||
                      state() === "loading" ||
                      actionNotShown()
                    }
                  >
                    <Show
                      when={state() === "approving"}
                      fallback={<T>Approve</T>}
                    >
                      <Loader2 size={14} class="animate-spin" /> <T>Running…</T>
                    </Show>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void runDecision("deny")}
                    disabled={
                      state() === "approving" ||
                      state() === "denying" ||
                      state() === "loading"
                    }
                  >
                    <Show
                      when={state() === "denying"}
                      fallback={
                        <>
                          <X size={14} /> <T>Reject</T>
                        </>
                      }
                    >
                      <Loader2 size={14} class="animate-spin" />
                    </Show>
                  </Button>
                </Show>
              </div>

              <Show when={state() === "approved" && resultJSON()}>
                <details class="mt-3 min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2">
                  <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
                    <T>Result</T>
                  </summary>
                  <pre
                    tabindex="0"
                    class="mt-2 max-h-48 max-w-full overflow-auto overscroll-contain rounded-sm whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {resultJSON()}
                  </pre>
                </details>
              </Show>
            </div>
          </div>
          {standingBar()}
        </div>
      </Show>
    )
  }
}
