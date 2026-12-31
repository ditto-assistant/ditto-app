import { valueFields } from "@/components/notifications/approvalReview"
import { ReviewFields } from "@/components/notifications/ReviewFields"
import { useWaiting } from "@/components/pixel3d/waiting"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { activePersonalPRThreadId } from "@/lib/codeThreads"
import { latestQueryData } from "@/lib/queryData"
import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  Copy,
  Loader2,
  Monitor,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { searchApprovalContacts } from "@/api/approvalContacts"
import {
  approveToolApproval,
  NOT_SHOWN,
  rejectToolApproval,
  type SendEdits,
  type ShownMark,
  type ToolApproval,
} from "@/api/chatToolApprovals"
import {
  spaceChatAppPermissionsQueryKey,
  spaceChatAppReadAuditQueryKey,
} from "@/api/spaceChatAppPermissions"
import { grantToolStandingApproval } from "@/api/standingApprovals"
import { StandingApprovalBar } from "./StandingApprovalBar"
import { PageLinkApproval } from "./PageLinkApproval"
import { JobMemoryRequestDetails } from "./JobMemoryRequest"
import { isJobMemoryRow, jobMemoryRequest } from "@/lib/jobMemoryRequest"
import {
  formatPasskeyError,
  isBundledDesktopPasskeyUnsupported,
  requestPasskeyApprovalProof,
} from "@/api/passkeys"
import { isNativePlatform } from "@/lib/platform"
import {
  FLAG_AGENT_DIRECT_MESSAGING,
  FLAG_LOCAL_COMPUTERS,
  FLAG_TWEET_CARD,
} from "@/api/features"
import { Button } from "@/components/ui/button"
import { useOptionalLiveMode } from "@/contexts/LiveModeContext"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { requestLocalComputerLiveView } from "@/hooks/useHomeScreen"
import { refreshAgentDirectoryHeads } from "@/hooks/useChatAgentDirectory"
import {
  isToolApprovalUnavailable,
  toolApprovalQueryKey,
  useToolApproval,
} from "@/hooks/useToolApproval"
import {
  hydratedCardState,
  syncToolApprovalCardState,
  toolApprovalCardKey,
} from "@/lib/chatCardState"
import { msg, T, useT } from "@/i18n"
import { personalPRActionLabel } from "./personalPRActions"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toUserFacingError } from "@/lib/errors"
import {
  clearGenUIDraft,
  genUIDraftFor,
  saveGenUIDraft,
} from "@/lib/genUIDrafts"
import { requestRetryReply } from "@/lib/retryReply"
import {
  type EmailDraft,
  emailDraftFromFields,
  emailDraftToFields,
  emailEdits,
} from "@/lib/sendEdit"
import { invalidateSpaceQueries, isSpaceMutationTool } from "@/lib/spaceTools"
import { toast } from "@/lib/toast"
import { getErrorCode, getErrorStatus } from "@/types/errors"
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
import { channelPrivilegeRefusalText } from "./channelPrivilegeErrors"
import { sendEditRefusalText, TERMINAL_EDIT_REFUSALS } from "./sendEditErrors"
import { createShownMarkGuard } from "./shownMarkGuard"
import {
  closedToolApprovalText,
  openAgainText,
  OUTCOME_UNKNOWN,
  reopenedToolApprovalText,
  toolApprovalRefusal,
  visibleToolHost,
  visibleToolText,
  wasReopened,
} from "./toolApprovalNotices"
import { CHAT_SEND_APPS, ChatSendApproval } from "./TelegramSendApproval"
import { TweetCard } from "./TweetCard"
import { resolveChatAppLink } from "@/lib/chatAppLinks"
import {
  closeListedApproval,
  decidableApprovalsKey,
  outcomeIsUnknown,
} from "@/hooks/useNotificationInbox"
import {
  holdFocusWhileDropped,
  restoreFocusIfDropped,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { X_WRITE_TOOLS } from "@/lib/tweetCardState"
import { OpenInChatAppButton } from "./OpenInChatAppButton"
import { agentHandoffFromApproval } from "@/lib/agentHandoff"
import { AgentHandoffThread } from "./AgentHandoffThread"
import { type ToolApprovalProposal } from "./toolApprovalCardProtocol"

/** The held chat sends a card draws as a message, by tool name. */
const CHAT_SEND_TOOLS: Readonly<Record<string, string>> = {
  telegram_send_message: "telegram",
  whatsapp_send_message: "whatsapp",
  slack_personal_send_message: "slack",
  google_messages_send_message: "googlemessages",
  discord_send_message: "discord",
  discord_reply_message: "discord",
  groupme_send_message: "groupme",
  groupme_send_composed_message: "groupme",
  groupme_send_availability_reminder: "groupme",
  teamsnap_create_forum_post: "teamsnap",
  teamsnap_create_forum_topic: "teamsnap",
}

/** Native email sends a card draws as an email, by tool name. */
const EMAIL_SEND_TOOLS: Readonly<
  Record<string, { provider: "gmail"; isReply?: boolean }>
> = {
  gmail_send: { provider: "gmail" },
}

/**
 * Applied Space approvals already invalidated for a QueryClient session, keyed
 * by `${uid}:${approvalId}` so multiple cards or remounts for the same
 * historical approval do not trigger repeated Space query refetches.
 */
const invalidatedSpaceApprovals = new WeakMap<QueryClient, Set<string>>()

type CardState =
  | "loading"
  | "pending"
  | "approving"
  | "rejecting"
  | "applied"
  | "rejected"
  | "failed"
  | "expired"
  | "unavailable"
  | "load-error"

/** The server's words for a card that is over. */
const ENDED = new Set([
  "applied",
  "approved",
  "rejected",
  "denied",
  "dismissed",
  "cancelled",
  "failed",
  "expired",
])

const TERMINAL_STATES = new Set<CardState>([
  "applied",
  "rejected",
  "failed",
  "expired",
])

// Fields shown as readable rows, in this order. Everything else stays under
// "Review exact arguments" so an unfamiliar tool still shows the full call.
const HIGHLIGHT_FIELDS = [
  "to",
  "cc",
  "bcc",
  "subject",
  "task",
  "project",
  "prompt",
  "summary",
  "title",
  "name",
  "start",
  "end",
  "location",
  "attendees",
  "body",
  "text",
  "content",
  "description",
] as const

const FIELD_LABELS: Record<(typeof HIGHLIGHT_FIELDS)[number], string> = {
  to: msg("To"),
  cc: msg("Cc"),
  bcc: msg("Bcc"),
  subject: msg("Subject"),
  task: msg("Task"),
  project: msg("Project"),
  prompt: msg("Prompt"),
  summary: msg("Title"),
  title: msg("Title"),
  name: msg("Name"),
  start: msg("Starts"),
  end: msg("Ends"),
  location: msg("Location"),
  attendees: msg("Attendees"),
  body: msg("Message"),
  text: msg("Message"),
  content: msg("Content"),
  description: msg("Description"),
}

const GITHUB_REVIEW_FIELDS = [
  ["actor", msg("GitHub account")],
  ["repository", msg("Repository")],
  ["pullRequest", msg("Pull request")],
  ["commit", msg("Commit")],
  ["event", msg("Review action")],
  ["body", msg("Message")],
] as const

// A chat app's sending permission change (DITTO-3802): the server sends the
// change in words (channelprivileges.CardFields), never the account binding
// or state fingerprint. Labelled here so the card reads the same in chat, in
// Settings and on the Approvals page, where no envelope carries labels.
const CHANNEL_PRIVILEGE_TOOL = "propose_channel_privilege_change"
const CHANNEL_PRIVILEGE_FIELDS = [
  ["channel", msg("Chat app")],
  ["current_permission", msg("Now")],
  ["new_permission", msg("Change to")],
  ["what_it_means", msg("What it means")],
  ["recipients", msg("Allowlisted chats")],
  ["automation_account", msg("Automation account")],
  ["reason_given_by_ditto", msg("Ditto's reason")],
] as const

function displayValue(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  if (Array.isArray(value)) {
    const items = value
      .map((item) => displayValue(item))
      .filter((item): item is string => !!item)
    return items.length ? items.join(", ") : null
  }
  return null
}

function stateFromRow(row: ToolApproval): CardState {
  switch (row.status) {
    case "applying":
      return "approving"
    case "applied":
      return "applied"
    case "rejected":
      return "rejected"
    case "failed":
      return "failed"
    case "expired":
      return "expired"
    default:
      return "pending"
  }
}

// Approved sends whose provider outcome the server resolves from a durable
// receipt (row.delivery). The name decides only the copy shown while the send
// runs; the outcome itself always comes from the server.
const GROUPME_SENDS = new Set([
  "groupme_send_message",
  "groupme_send_composed_message",
  "groupme_send_availability_reminder",
])

/**
 * What "Try again" asks the agent. A failed delivery never reached GroupMe
 * (the server reports failed only for a rejected receipt or a call that never
 * claimed one), so a fresh send under a new operation is safe — and it still
 * comes back here for approval.
 */
export function groupMeRetryPrompt(ref: string | undefined): string {
  return [
    "My approved GroupMe message was not delivered. GroupMe rejected it before anything was sent.",
    "Please prepare the same message again with a new operation ID so I can approve it.",
    ref ? `Reference: ${ref}` : undefined,
  ]
    .filter(Boolean)
    .join("\n")
}

const hasLapsed = (expiresAt: string | null | undefined, now: number) => {
  if (!expiresAt) return false
  const at = Date.parse(expiresAt)
  return Number.isFinite(at) && at <= now
}

/**
 * Renders one approval argument value with bounded width and clean wrapping.
 * Long values stay collapsed to 12rem with a visible bottom fade and an
 * explicit "Show more" / "Show less" toggle instead of an invisible inner
 * scrollbar or scroll trap, so reviewers always see when more text exists.
 */
const ApprovalRowValue: Component<{ value: string }> = (props) => {
  const [expanded, setExpanded] = createSignal(false)
  const [overflows, setOverflows] = createSignal(false)
  let valueRef: HTMLDivElement | undefined

  const measureOverflow = () => {
    if (!valueRef || expanded()) return
    setOverflows(valueRef.scrollHeight > valueRef.clientHeight + 1)
  }

  createEffect(
    () => props.value,
    () => {
      setExpanded(false)
      queueMicrotask(measureOverflow)
    }
  )

  onSettled(() => {
    measureOverflow()
    if (!valueRef || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measureOverflow)
    observer.observe(valueRef)
    return () => observer.disconnect()
  })

  return (
    <dd class="min-w-0 max-w-full">
      <div class="relative min-w-0 max-w-full">
        <div
          ref={(el) => {
            valueRef = el
          }}
          data-approval-row-value
          class={
            expanded()
              ? "min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] [word-break:break-word]"
              : "min-w-0 max-w-full max-h-48 overflow-hidden whitespace-pre-wrap [overflow-wrap:anywhere] [word-break:break-word]"
          }
        >
          {props.value}
        </div>
        <Show when={overflows() && !expanded()}>
          <div
            aria-hidden="true"
            class="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-muted/95 to-transparent"
          />
        </Show>
      </div>
      <Show when={overflows() || expanded()}>
        <button
          type="button"
          class="mt-1 inline-flex items-center rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={expanded() ? "true" : "false"}
          data-approval-row-toggle
          onClick={() => setExpanded((open) => !open)}
        >
          <Show when={expanded()} fallback={<T>Show more</T>}>
            <T>Show less</T>
          </Show>
        </button>
      </Show>
    </dd>
  )
}

export const ToolApprovalCard: Component<{
  proposal: ToolApprovalProposal
  fromDigest?: boolean
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const localComputersEnabled = useCachedFeature(FLAG_LOCAL_COMPUTERS)
  const liveMode = useOptionalLiveMode()
  const queryClient = useQueryClient()
  const approvalId = () => props.proposal.spec.approvalId
  const query = useToolApproval(approvalId)

  const [deciding, setDeciding] = createSignal<
    "approve" | "always" | "reject" | null
  >(null)
  // "Always allow" was what landed, for the outcome line.
  const [reviewAlways, setReviewAlways] = createSignal(false)
  const [alwaysAllowed, setAlwaysAllowed] = createSignal(false)
  const [decisionError, setDecisionError] = createSignal("")
  // Set by a refusal no retry of this draft can fix (TERMINAL_EDIT_REFUSALS).
  const [refused, setRefused] = createSignal(false)
  const [decidedHere, setDecidedHere] = createSignal(false)
  // A passkey proof is being asked for: the person is still approving.
  const [provingPasskey, setProvingPasskey] = createSignal(false)
  // An Approve sent without a passkey proof has not landed yet: the first
  // request has not answered (the server may still ask for a passkey added
  // after the card loaded), a passkey retry is still out, or a failed
  // request's row is still being re-read. Cleared only once the decision has
  // settled, never when a request merely answers.
  const [awaitingServerGate, setAwaitingServerGate] = createSignal(false)
  const [approvedHere, setApprovedHere] = createSignal(false)
  // The reference the approve call answered with, until the row carries one.
  const [responseRef, setResponseRef] = createSignal<string | undefined>()
  const [retrying, setRetrying] = createSignal(false)
  // The person's wording for an editable send, undefined while untouched.
  // It is kept in the session draft store (genUIDrafts, the same store Gen UI
  // forms use) under the account AND the approval, written synchronously on
  // every keystroke: a refetch, a failed send, a remount or a reload of the
  // tab brings the same words back, an emptied message stays empty (`""` is
  // an edit, not "untouched"), and another account signed in on this tab
  // never sees it. Reading it through the key makes a change of account or
  // approval switch drafts in one step. Without a signed-in account there is
  // nowhere safe to keep it, so it lives only in this card.
  const draftKey = () => {
    const uid = auth.user()?.uid
    return uid ? `tool-approval:${uid}:${approvalId()}` : ""
  }
  const [localDraft, setLocalDraft] = createSignal<string | undefined>()
  const draft = (): string | undefined => {
    const key = draftKey()
    return key ? genUIDraftFor(key)?.reply : localDraft()
  }
  const setDraft = (value: string | undefined) => {
    const key = draftKey()
    if (!key) {
      setLocalDraft(value)
      return
    }
    if (value === undefined) clearGenUIDraft(key)
    else saveGenUIDraft(key, { reply: value })
  }
  // An email's changes, field by field, in the same store and under the
  // same key: `fields` holds To, Cc, Bcc, subject and body, each absent
  // until the person changes it.
  const [localEmailDraft, setLocalEmailDraft] = createSignal<EmailDraft>({})
  const emailDraft = (): EmailDraft => {
    const key = draftKey()
    return key
      ? emailDraftFromFields(genUIDraftFor(key)?.fields)
      : localEmailDraft()
  }
  const setEmailDraft = (next: EmailDraft) => {
    const key = draftKey()
    const empty = Object.keys(next).length === 0
    if (!key) {
      setLocalEmailDraft(next)
      return
    }
    if (empty) clearGenUIDraft(key)
    else saveGenUIDraft(key, { fields: emailDraftToFields(next) })
  }
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let statusRef!: HTMLElement

  let decisionInFlight = false
  const [confirmed, setConfirmed] = createSignal<ToolApproval | undefined>()
  let decisionGeneration = 0
  createEffect(
    () => `${auth.user()?.uid ?? ""}:${approvalId()}`,
    () => {
      decisionGeneration += 1
      decisionInFlight = false
      setConfirmed(undefined)
      setDeciding(null)
      setDecisionError("")
      setAnswer(undefined)
      setRefused(false)
      setDecidedHere(false)
      setProvingPasskey(false)
      setAwaitingServerGate(false)
      setApprovedHere(false)
      setResponseRef(undefined)
      setRetrying(false)
      setReviewAlways(false)
      setAlwaysAllowed(false)
      setLocalDraft(undefined)
      setLocalEmailDraft({})
    }
  )
  onCleanup(() => {
    decisionGeneration += 1
  })

  // A card left open past the TTL must stop offering Approve even if nothing
  // refetches it; the server refuses a lapsed row either way.
  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 15_000)
  onCleanup(() => clearInterval(clock))

  // Guarded read: a pending query never suspends the message list, and a
  // background refetch (such as invalidateQueries right after a decision)
  // never holds local card interactions like expanding a decided card.
  const row = (): ToolApproval | undefined => {
    const local = confirmed()
    if (local && local.status !== "applying") return local
    const current = latestQueryData(query)
    // Approval can return before execution finishes; adopt later poll outcomes.
    if (local?.status === "applying" && current?.status !== "pending")
      return current ?? local
    return local ?? current
  }

  // Why the last approval here ran nothing. It is about the row as it was read
  // then: a later read or a live update brings what the server says now.
  const [answer, setAnswer] = createSignal<{
    code?: string
    readAt: number
    shownMark: ShownMark
  }>()
  const refusal = () => toolApprovalRefusal(t, answer()?.code)
  // What this session was told counts only until the server has an end state. A
  // read that was under way can still say "pending" after a live update did.
  const rowIsOpen = () =>
    (row()?.status ?? "pending") === "pending" &&
    !ENDED.has(
      hydratedCardState(auth.user()?.uid, toolApprovalCardKey(approvalId()))
        ?.status ?? ""
    )
  const unknownToPerson = () =>
    rowIsOpen() && outcomeIsUnknown(auth.user()?.uid, approvalId())
  const closedByAnswer = () => {
    if (!rowIsOpen()) return undefined
    // It may have run, so an old "pending" must not offer it again.
    if (unknownToPerson()) return closedToolApprovalText(t, OUTCOME_UNKNOWN)
    return refusal()?.closed && answer()?.readAt === query.dataUpdatedAt
      ? refusal()?.notRun
      : undefined
  }
  // The current tool is not on the card, so it can't be approved: there is no
  // mark of it, or only the one that was just refused.
  const toolNotShown = () => {
    const mark = row()?.shownMark
    if (!mark) return !!refusal()?.toolChanged || wasReopened(row())
    return !!refusal()?.toolChanged && mark === answer()?.shownMark
  }

  const markGuard = createShownMarkGuard(
    () => `${auth.user()?.uid ?? ""}:${approvalId()}`,
    () => row()?.shownMark
  )

  const state = createMemo<CardState>(() => {
    const local = deciding()
    if (local) return local === "reject" ? "rejecting" : "approving"
    const hydrated = hydratedCardState(
      auth.user()?.uid,
      toolApprovalCardKey(approvalId())
    )
    const hydratedTerminalState = (
      status: string | undefined
    ): CardState | undefined => {
      switch (status) {
        case "applied":
        case "approved":
          return "applied"
        case "rejected":
        case "denied":
        case "dismissed":
        case "cancelled":
          return "rejected"
        case "failed":
          return "failed"
        case "expired":
          return "expired"
        default:
          return undefined
      }
    }
    const current = row()
    if (current) {
      const fromRow = stateFromRow(current)
      if (fromRow === "pending") {
        if (closedByAnswer()) return "failed"
        // Server-authoritative hydrated card state (from history or realtime
        // chat.card.updated) outranks a stale cached pending row so a decided
        // card never stays actionable.
        const settled = hydratedTerminalState(hydrated?.status)
        if (settled) return settled
        if (hasLapsed(current.expiresAt, now())) return "expired"
      }
      return fromRow
    }
    if (hasLapsed(props.proposal.spec.expiresAt, now())) return "expired"
    if (hydrated) {
      const settled = hydratedTerminalState(hydrated.status)
      if (settled) return settled
      switch (hydrated.status) {
        case "unavailable":
          return "unavailable"
        case "applying":
          return "approving"
        default:
          // Status-only pending frame without an authorized ToolApproval row
          // (non-decider thread viewer): never expose Approve/Reject controls.
          return "unavailable"
      }
    }
    if (query.isError) {
      return isToolApprovalUnavailable(query.error)
        ? "unavailable"
        : "load-error"
    }
    return "loading"
  })

  // Report currently shown pending chat approval card IDs to the active live
  // voice session so verbal approval enforces exact single-card matching
  // (DITTO-3497). No screen-visibility gating is performed.
  createEffect(
    () => ({
      id: approvalId(),
      pending: state() === "pending",
      active: liveMode?.isActive() ?? false,
    }),
    ({ id, pending, active }) => {
      if (!liveMode || !id || !active || !pending) return
      liveMode.reportShownApprovalCard(id, true)
      return () => {
        liveMode.reportShownApprovalCard(id, false)
      }
    }
  )

  // A tool that runs any operation is stored under its generic title
  // ("Execute Operation"), which says nothing about what is being approved.
  // The envelope's operation title is used only when the server row is an
  // operation-running tool whose operation argument names that same
  // operation: the row stays the authority.
  const operationTitle = () => {
    const operation = props.proposal.spec.operation?.trim()
    const named = props.proposal.spec.toolTitle?.trim()
    if (!operation || !named) return undefined
    const current = row()
    if (!current) return named
    if (!isOperationRunnerTool(current.toolName)) return undefined
    return rowOperation(current.arguments ?? undefined) === operation
      ? named
      : undefined
  }

  const chatAppRead = () => {
    const current = row()
    if (current) return current.chatAppRead ?? undefined
    return props.proposal.spec.chatAppRead ?? undefined
  }

  const isNonOwnerChatAppReadViewer = () => {
    const info = chatAppRead()
    if (!info) return false
    const viewerUid = auth.user()?.uid
    if (info.ownerUid && viewerUid) return viewerUid !== info.ownerUid
    return state() === "unavailable"
  }

  const isMemberTriggeredChatAppRead = () => {
    const info = chatAppRead()
    if (!info) return false
    const calledBy = row()?.calledByUid?.trim()
    const viewerUid = auth.user()?.uid
    if (calledBy && viewerUid && calledBy !== viewerUid) return true
    return Boolean(info.requesterName?.trim())
  }

  const title = () => {
    const info = chatAppRead()
    if (info) {
      if (isNonOwnerChatAppReadViewer()) {
        return t(msg("Waiting for space owner to allow {{appName}} messages"), {
          appName: info.appName,
        })
      }
      if (info.prompt?.trim()) return info.prompt.trim()
    }
    return (
      operationTitle() ||
      row()?.toolTitle?.trim() ||
      (isJobMemoryRow(row()) ? "" : props.proposal.spec.toolTitle?.trim()) ||
      row()?.toolName ||
      props.proposal.spec.toolName
    )
  }

  // The envelope comes from the chat, so it says nothing on a job's card.
  const appName = () =>
    isJobMemoryRow(row())
      ? undefined
      : chatAppRead()?.appName?.trim() ||
        props.proposal.spec.app?.trim() ||
        undefined
  // Drawn from the server's row only, never from the chat envelope.
  const jobMemory = createMemo(() => jobMemoryRequest(row()))
  // A request without readable text can be declined, not approved.
  const jobMemoryUnreadable = () => isJobMemoryRow(row()) && !jobMemory()
  const isGitHubReview = () =>
    (row()?.toolName ?? props.proposal.spec.toolName) ===
    "personal_github_submit_review"
  const isXWrite = () =>
    !!X_WRITE_TOOLS[row()?.toolName ?? props.proposal.spec.toolName] ||
    row()?.presentation?.kind === "tweet_send" ||
    row()?.presentation?.standingApprovalDisabled === true
  const offersAlwaysAllow = () =>
    (chatAppRead()
      ? !isMemberTriggeredChatAppRead() && !isNonOwnerChatAppReadViewer()
      : !!props.proposal.spec.alwaysAllowKey) &&
    !row()?.requiresPasskey &&
    !isJobMemoryRow(row()) &&
    !personalPRActionLabel(row()?.toolName ?? props.proposal.spec.toolName) &&
    !isXWrite()
  // A held send the agent talked around ("ready for you to send"); anything
  // else stopped the agent, which carries on once this is decided.
  const isSend = () => !!props.proposal.spec.continue && !isJobMemoryRow(row())

  // Before the row loads the envelope fills the card so it does not jump, but
  // Approve stays disabled until the server's copy replaces it. A GitHub
  // review or a sending permission change shows nothing until then: unverified
  // values would read as the account's current and proposed settings.
  const args = createMemo<Record<string, unknown>>(() => {
    const current = row()
    if (current) return current.arguments ?? {}
    if (
      personalPRActionLabel(props.proposal.spec.toolName) ||
      props.proposal.spec.toolName === CHANNEL_PRIVILEGE_TOOL
    )
      return {}
    return props.proposal.spec.arguments ?? {}
  })

  // Labels the backend formatted for this card, by argument key.
  const serverLabels = createMemo(() => {
    const labels = new Map<string, string>()
    for (const field of props.proposal.spec.fields ?? []) {
      if (field.key && field.label) labels.set(field.key, field.label)
    }
    return labels
  })

  const compose = useOptionalComposeContext()
  const postedLabel = () =>
    args().event === "COMMENT"
      ? t(msg("Comment posted on GitHub"))
      : args().event === "REQUEST_CHANGES"
        ? t(msg("Changes requested on GitHub"))
        : t(msg("PR approved on GitHub"))
  const reviewAction = () =>
    args().event === "COMMENT"
      ? t(msg("Post comment"))
      : args().event === "REQUEST_CHANGES"
        ? t(msg("Request changes"))
        : t(msg("Approve PR"))
  const githubReviewNotSent = () =>
    isGitHubReview() &&
    row()?.error ===
      "This review was not sent. Check the pull request and connection, then request a new approval."
  const githubReviewComments = createMemo(() => {
    if (!isGitHubReview()) return []
    const raw = args().comments
    if (!Array.isArray(raw)) return []
    return raw.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return []
      const item = entry as Record<string, unknown>
      if (
        typeof item.path !== "string" ||
        !item.path.trim() ||
        typeof item.line !== "number" ||
        !Number.isSafeInteger(item.line) ||
        item.line < 1 ||
        typeof item.body !== "string" ||
        !item.body.trim()
      ) {
        return []
      }
      const side =
        item.side === "LEFT" || item.side === "RIGHT" ? item.side : "RIGHT"
      return [{ path: item.path, line: item.line, side, body: item.body }]
    })
  })
  const githubReviewUrl = createMemo(() => {
    if (!isGitHubReview()) return null
    const value = args()
    if (
      typeof value.repository !== "string" ||
      typeof value.pullRequest !== "number" ||
      !Number.isSafeInteger(value.pullRequest) ||
      value.pullRequest < 1
    ) {
      return null
    }
    const parts = value.repository.split("/")
    if (
      parts.length !== 2 ||
      parts.some(
        (seg) =>
          !seg || seg === "." || seg === ".." || !/^[A-Za-z0-9_.-]+$/.test(seg)
      )
    ) {
      return null
    }
    return `https://github.com/${parts[0]}/${parts[1]}/pull/${value.pullRequest}`
  })
  const githubReviewDetailsComplete = () => {
    if (!isGitHubReview()) return true
    const value = args()
    const rawComments = value.comments
    const commentsValid =
      rawComments === undefined ||
      (Array.isArray(rawComments) &&
        rawComments.length === githubReviewComments().length)
    return (
      typeof value.actor === "string" &&
      !!value.actor.trim() &&
      typeof value.repository === "string" &&
      !!value.repository.trim() &&
      typeof value.pullRequest === "number" &&
      Number.isSafeInteger(value.pullRequest) &&
      value.pullRequest > 0 &&
      typeof value.commit === "string" &&
      /^[0-9a-f]{40}$/.test(value.commit) &&
      typeof value.event === "string" &&
      ["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(value.event) &&
      typeof value.body === "string" &&
      commentsValid
    )
  }

  // Readable rows: the familiar fields first (translated labels), then every
  // other argument the backend labelled, so an unfamiliar tool (a HighLevel
  // calendar lookup) still shows what it will do. Values are the server row's.
  const rows = createMemo(() => {
    if (isJobMemoryRow(row())) return []
    if (isGitHubReview()) {
      return GITHUB_REVIEW_FIELDS.flatMap(([key, label]) => {
        const value = displayValue(args()[key])
        return value ? [{ key, label: t(label), value }] : []
      })
    }
    // The server row is authoritative once loaded; the envelope may be a
    // lookalike (as isGitHubReview and isXWrite).
    if (
      (row()?.toolName ?? props.proposal.spec.toolName) ===
      CHANNEL_PRIVILEGE_TOOL
    ) {
      return CHANNEL_PRIVILEGE_FIELDS.flatMap(([key, label]) => {
        const value = displayValue(args()[key])
        return value ? [{ key, label: t(label), value }] : []
      })
    }
    const current = args()
    const known = HIGHLIGHT_FIELDS.flatMap((key) => {
      if (
        (key === "task" || key === "project" || key === "prompt") &&
        !props.fromDigest
      )
        return []
      const value = displayValue(current[key])
      return value ? [{ key, label: t(FIELD_LABELS[key]), value }] : []
    })
    const shown = new Set<string>(known.map((item) => item.key))
    const operation = props.proposal.spec.operation?.trim()
    const labelled = [...serverLabels()].flatMap(([key, label]) => {
      if (shown.has(key)) return []
      const raw = current[key]
      // The operation is the card's title already.
      if (operation && typeof raw === "string" && raw.trim() === operation)
        return []
      const value =
        displayValue(raw) ??
        (raw && typeof raw === "object" ? JSON.stringify(raw) : null)
      return value ? [{ key, label, value }] : []
    })
    return [...known, ...labelled].slice(0, 10)
  })

  const localComputerId = () => {
    if (!localComputersEnabled()) return undefined
    const id = row()?.computerId
    return id && id.startsWith("host:") ? id : undefined
  }
  const openLocalComputerLiveView = () => {
    const computerId = localComputerId()
    if (!computerId) return
    const currentArgs = args()
    const parseCoord = (value: unknown): number | undefined => {
      if (value === null || value === undefined) return undefined
      if (typeof value === "string" && value.trim() === "") return undefined
      const n = Number(value)
      return Number.isFinite(n) ? n : undefined
    }
    const parsedX = parseCoord(currentArgs.x ?? currentArgs.targetX)
    const parsedY = parseCoord(currentArgs.y ?? currentArgs.targetY)
    const parsedW = parseCoord(
      currentArgs.frameWidth ??
        currentArgs.screenWidth ??
        currentArgs.screenshotWidth
    )
    const parsedH = parseCoord(
      currentArgs.frameHeight ??
        currentArgs.screenHeight ??
        currentArgs.screenshotHeight
    )
    const hasCoords = parsedX !== undefined && parsedY !== undefined
    const label =
      (typeof currentArgs.app === "string" && currentArgs.app.trim()) ||
      (typeof currentArgs.targetApp === "string" &&
        currentArgs.targetApp.trim()) ||
      title()
    requestLocalComputerLiveView({
      computerId,
      focusTarget: {
        x: hasCoords ? parsedX : undefined,
        y: hasCoords ? parsedY : undefined,
        frameWidth: parsedW,
        frameHeight: parsedH,
        label,
        approvalId: approvalId(),
      },
    })
  }

  const isWhatsAppSend = () => row()?.toolName === "whatsapp_send_message"
  const whatsAppSendConfirmed = () => {
    const result = row()?.result
    return (
      !!result &&
      typeof result === "object" &&
      "status" in result &&
      result.status === "succeeded" &&
      "is_from_self" in result &&
      result.is_from_self === true
    )
  }

  const isGroupMeSend = () =>
    GROUPME_SENDS.has(row()?.toolName ?? props.proposal.spec.toolName)
  const delivery = () => row()?.delivery ?? undefined
  // A send with a delivery outcome reads as approved whatever GroupMe said:
  // the person did approve it, and the outcome line below says what happened.
  const deliveryApproved = () =>
    isGroupMeSend() && (row()?.status === "applying" || !!delivery())

  const whatsAppApproved = () =>
    (isWhatsAppSend() &&
      (row()?.status === "applying" || state() === "applied")) ||
    deliveryApproved()

  const deliveryRef = () => row()?.errorRef || responseRef()

  const copyReference = async () => {
    const ref = deliveryRef()
    if (!ref) return
    if (await copyTextToClipboard(ref))
      toast.success(t(msg("Reference copied")))
  }

  const retryDelivery = async () => {
    if (retrying()) return
    setRetrying(true)
    const receipt = await requestRetryReply({
      prompt: groupMeRetryPrompt(deliveryRef()),
    })
    if (
      receipt.status !== "started" &&
      receipt.status !== "queued" &&
      receipt.status !== "completed"
    ) {
      setRetrying(false)
      // The composer says itself why it held a message back.
      if (receipt.status === "unavailable")
        toast.error(t(msg("Couldn't reach Ditto. Try again from the chat.")))
    }
  }

  // Copy comes from the backend's machine code for the edit refusals this
  // card can cause (an allowlist; never the wire text), then from the
  // status. A refused edit leaves the row pending and the draft kept.
  const decisionErrorText = (error: unknown): string => {
    const refusal =
      sendEditRefusalText(t, getErrorCode(error)) ??
      channelPrivilegeRefusalText(t, getErrorCode(error))
    if (refusal) return refusal
    switch (getErrorStatus(error)) {
      case 400:
        return t(
          msg(
            "Ditto couldn't accept this answer. Check the request and try again."
          )
        )
      case 404:
        return t(msg("You can't decide this request."))
      case 409:
        return t(msg("This request was already decided or has expired."))
      default:
        // A lost response may still have reached Ditto, so the Telegram card
        // promises only what it knows: the person's words are still here.
        if (isChatSend() || isEmailSend())
          return t(msg("Couldn't reach Ditto. Your draft is kept — try again."))
        // A known send drawn on the generic card (its row has no
        // presentation) may still have gone out: never say nothing changed
        // (review f_254a8150147f).
        if (isGitHubReview())
          return t(
            msg(
              "Couldn’t confirm the decision. Check the PR on GitHub before retrying."
            )
          )
        return sendIntent()
          ? t(
              msg(
                "Ditto couldn't confirm whether this was sent. Check before trying again."
              )
            )
          : t(msg("Couldn't reach Ditto. Nothing was changed — try again."))
    }
  }

  // Why this card is open again: what the server keeps on it, and in addition
  // what the approval here was just answered with.
  const reopenedNotice = () =>
    state() === "pending" ? reopenedToolApprovalText(t, row()) : undefined
  const answerNotice = () =>
    state() !== "pending" || answer()?.code === row()?.noteCode
      ? undefined
      : refusal()?.closed
        ? // Closed by its answer, yet still open on the server.
          wasReopened(row())
          ? undefined
          : openAgainText(t)
        : refusal()?.notRun
  const currentToolDescription = () =>
    wasReopened(row()) ? visibleToolText(row()?.toolDescription) : ""
  const currentToolHost = () =>
    wasReopened(row()) ? visibleToolHost(row()?.toolHost) : ""
  // Why this card is closed without a result.
  const closedNotice = () =>
    state() === "failed"
      ? (closedToolApprovalText(t, row()?.noteCode) ??
        closedByAnswer() ??
        // The server keeps no code on a job's card, only its English text.
        (isJobMemoryRow(row()) && refusal()?.closed
          ? refusal()?.notRun
          : undefined))
      : undefined

  // A failed card asks for nothing any more, whether or not it says why.
  const isClosed = () => state() === "failed" || !!closedNotice()

  const outcomeUnknown = () =>
    row()?.noteCode === OUTCOME_UNKNOWN || unknownToPerson()
  /** Closed by the server before anything ran. */
  const closedNotRun = () => !!closedNotice() && !outcomeUnknown()

  // A signed proposal is immutable. Require a confirmed discard before
  // putting editable text in this PR's composer for a fresh proposal.
  const editReview = async () => {
    const thread = activePersonalPRThreadId(),
      uid = auth.user()?.uid,
      id = approvalId()
    if (
      !compose ||
      !thread ||
      !uid ||
      compose.message() ||
      !isGitHubReview() ||
      !githubReviewDetailsComplete()
    )
      return
    const { event, body } = args()
    const comments = githubReviewComments()
    const replacement =
      t(
        msg(
          "Prepare a new GitHub review draft for my confirmation. Keep this event and text."
        )
      ) +
      "\n" +
      JSON.stringify(
        { event, body, ...(comments.length ? { comments } : {}) },
        null,
        2
      )
    if (
      !(await decide("reject")) ||
      auth.user()?.uid !== uid ||
      thread !== activePersonalPRThreadId() ||
      id !== approvalId() ||
      compose.message()
    )
      return
    compose.setMessage(replacement)
    compose.focusMainInput()
  }
  const decide = async (
    decision: "approve" | "always" | "reject",
    send: { edits?: SendEdits; expectedSender?: string } = {}
  ) => {
    if (decisionInFlight || deciding() || state() !== "pending") return
    if (decision !== "reject" && (toolNotShown() || jobMemoryUnreadable()))
      return
    if (decision !== "reject" && !markGuard.ready()) {
      // The same card can be on the page twice: the notice next to the click.
      const card = `[data-tool-approval="${CSS.escape(approvalId())}"]`
      const notice = (
        document.activeElement?.closest(card) ?? document.querySelector(card)
      )?.querySelector<HTMLElement>("[data-tool-approval-reason]")
      notice?.scrollIntoView?.({ block: "nearest" })
      notice?.focus({ preventScroll: true })
      // Never a click that does nothing: without a notice it says so here.
      if (!notice) setDecisionError(openAgainText(t))
      return
    }
    const id = approvalId()
    const uid = auth.user()?.uid
    if (!uid) return
    // What the person sees now. The row may change before the request goes out,
    // while a passkey is asked for, and the server compares this with the card.
    const shownMark = row()?.shownMark ?? NOT_SHOWN
    const textShown = jobMemory() ? true : undefined
    setReviewAlways(false)
    decisionInFlight = true
    const generation = decisionGeneration
    // A disabled button loses the focus; it returns if the card stays open.
    const focusedCard = document.activeElement?.closest("[data-tool-approval]")
    // The card may be another element by the time the answer is here: its
    // message is drawn again when the server says that the card changed.
    const copies = () =>
      Array.from(
        document.querySelectorAll(`[data-tool-approval="${CSS.escape(id)}"]`)
      )
    // With several copies on the page, the one in the same place is meant.
    const place = focusedCard ? copies().indexOf(focusedCard) : -1
    const answerOnCard = () => {
      const card = focusedCard?.isConnected
        ? focusedCard
        : (copies()[place] ?? copies().at(-1))
      return Array.from(
        card?.querySelectorAll<HTMLElement>("[data-tool-approval-feedback]") ??
          []
      ).at(-1)
    }
    /** This card is off the page: the new one gets the focus once it says why. */
    const focusRedrawn = () => {
      if (focusedCard && !focusedCard.isConnected && auth.user()?.uid === uid)
        holdFocusWhileDropped(answerOnCard, {
          preventScroll: true,
          windowMs: 3000,
        })
    }
    setDecisionError("")
    setDeciding(decision)
    let passkeyProof: string | undefined
    if (decision !== "reject" && row()?.requiresPasskey) {
      if (isNativePlatform() || isBundledDesktopPasskeyUnsupported()) {
        decisionInFlight = false
        setDecisionError(
          isBundledDesktopPasskeyUnsupported()
            ? t(msg("Approve this purchase on heyditto.ai in your browser."))
            : t(
                msg("Approve this purchase on heyditto.ai or in Ditto Desktop.")
              )
        )
        setDeciding(null)
        return
      }
      setProvingPasskey(true)
      const proofRes = await requestPasskeyApprovalProof(id).finally(() =>
        setProvingPasskey(false)
      )
      if (
        generation !== decisionGeneration ||
        approvalId() !== id ||
        auth.user()?.uid !== uid
      )
        return
      if (proofRes.err || !proofRes.ok) {
        decisionInFlight = false
        setDecisionError(formatPasskeyError(proofRes.err, t).message)
        setDeciding(null)
        return
      }
      passkeyProof = proofRes.ok
    }

    const prePresentation = emailPresentation()
    const gated = decision !== "reject" && !passkeyProof
    // The gate stays closed until this decision settles below: a 428 leads to
    // a passkey retry, and a failed request to a re-read of the row, and the
    // thread must not open on either while the row still reads pending.
    const releaseGate = () => {
      if (gated && generation === decisionGeneration)
        setAwaitingServerGate(false)
    }
    if (gated) setAwaitingServerGate(true)
    setAnswer(undefined)
    let response = await (decision === "reject"
      ? rejectToolApproval(id)
      : approveToolApproval(id, {
          always: decision === "always" && !passkeyProof,
          edits: send.edits,
          expectedSender: send.expectedSender,
          passkeyProof,
          shownMark,
          textShown,
        }))

    // If the server responds 428 passkey_required or 400 passkey_always_not_allowed
    // (e.g. a passkey was added after the card loaded), prompt for passkey
    // verification once and retry as a single approval.
    if (
      decision !== "reject" &&
      !passkeyProof &&
      response.err &&
      (getErrorStatus(response.err) === 428 ||
        getErrorCode(response.err) === "passkey_required" ||
        getErrorCode(response.err) === "passkey_always_not_allowed")
    ) {
      if (isNativePlatform() || isBundledDesktopPasskeyUnsupported()) {
        decisionInFlight = false
        setDecisionError(
          isBundledDesktopPasskeyUnsupported()
            ? t(msg("Approve this purchase on heyditto.ai in your browser."))
            : t(
                msg("Approve this purchase on heyditto.ai or in Ditto Desktop.")
              )
        )
        releaseGate()
        setDeciding(null)
        return
      }
      setProvingPasskey(true)
      const proofRes = await requestPasskeyApprovalProof(id).finally(() =>
        setProvingPasskey(false)
      )
      if (
        generation !== decisionGeneration ||
        approvalId() !== id ||
        auth.user()?.uid !== uid
      )
        return
      if (proofRes.err || !proofRes.ok) {
        decisionInFlight = false
        setDecisionError(formatPasskeyError(proofRes.err, t).message)
        releaseGate()
        setDeciding(null)
        return
      }
      passkeyProof = proofRes.ok
      response = await approveToolApproval(id, {
        always: false,
        edits: send.edits,
        expectedSender: send.expectedSender,
        passkeyProof,
        shownMark,
        textShown,
      })
    }
    // Whatever the outcome, the server row moved (or was already settled), so
    // the agent pane's "needs you" badge is re-read.
    void refreshAgentDirectoryHeads(queryClient)
    if (
      !response.err &&
      decision !== "reject" &&
      auth.user()?.uid === uid &&
      response.ok.status === "applied" &&
      emailSendConfirmed(response.ok.result)
    ) {
      emitGmailSentReceipt({
        scope: uid,
        source: "tool",
        id,
        presentation: response.ok.presentation ?? prePresentation,
        t,
      })
    }
    if (
      generation !== decisionGeneration ||
      approvalId() !== id ||
      auth.user()?.uid !== uid
    ) {
      if (response.err) focusRedrawn()
      return
    }
    decisionInFlight = false
    if (!response.err) {
      // The server answered with the decision it recorded: it has landed.
      releaseGate()
      const downgradedFromAlways =
        decision === "always" && Boolean(passkeyProof)
      setAlwaysAllowed(decision === "always" && !passkeyProof)
      if (downgradedFromAlways) {
        toast.info(
          t(
            msg(
              "Approved once. Passkey-protected purchases can't be always allowed."
            )
          )
        )
      }
      setConfirmed(response.ok)
      syncToolApprovalCardState(queryClient, uid, response.ok)
      if (decision !== "reject" && (response.ok.chatAppRead || chatAppRead())) {
        void queryClient
          .invalidateQueries({
            queryKey: spaceChatAppPermissionsQueryKey(uid),
          })
          .catch(() => {})
        void queryClient
          .invalidateQueries({
            queryKey: spaceChatAppReadAuditQueryKey(uid),
          })
          .catch(() => {})
      }
      // The response already contains the authoritative outcome. Settling it
      // must not wait for a second request on a slow or offline connection.
      setDecidedHere(true)
      if (decision !== "reject") setApprovedHere(true)
      setDeciding(null)
      // Publish the confirmed outcome; sibling clients mirror via WebSocket
      // `chat.card.updated`, so no follow-up GET refetch is needed here.
      flush()
      return response.ok.status === "rejected"
    }
    if (response.err) {
      setResponseRef(toUserFacingError(response.err, t).referenceId)
      setAnswer({
        code: getErrorCode(response.err),
        readAt: query.dataUpdatedAt,
        shownMark,
      })
      flush()
      const code = getErrorCode(response.err)
      if (code && uid && refusal()?.closed) {
        // In a list of what is still open, the card and its row go at once.
        const reason = refusal()?.notRun
        if (reason && isJobMemoryRow(row())) toast.error(reason)
        closeListedApproval(id, code, uid)
        flush()
      }
      if (refusal())
        void queryClient.invalidateQueries({ queryKey: decidableApprovalsKey })
      if (closedByAnswer()) {
        // It closes at once, even if the row can't be read again now.
        setDecidedHere(true)
        setDeciding(null)
        flush()
      }
      // The server records a failed approved call on the row, so re-reading it
      // below is what decides the card; this line covers everything else.
      const status = getErrorStatus(response.err)
      if (
        decision === "reject" &&
        (isChatSend() || isEmailSend()) &&
        status !== 404 &&
        status !== 409
      ) {
        // A failed dismiss changes nothing about the draft: the edits and
        // any earlier send refusal stay (review f_99fa5f4a59d3).
        setDecisionError(t(msg("Couldn't dismiss this draft. Try again.")))
      } else if (
        decision !== "reject" &&
        (status === 428 || getErrorCode(response.err) === "passkey_required")
      ) {
        setDecisionError(
          t(msg("Passkey verification is required to approve this purchase."))
        )
      } else if (!refusal()) {
        setDecisionError(decisionErrorText(response.err))
        if (decision !== "reject")
          setRefused(
            TERMINAL_EDIT_REFUSALS.has(getErrorCode(response.err) ?? "")
          )
      }
    }
    // Explicitly refetch the live row even when the query is disabled for a
    // hydrated pending card (`invalidateQueries` skips disabled queries, which
    // left cards stuck on pending after a 409 or a server-side 500 after DB
    // commit).
    const refetchResult = await query.refetch().catch(() => undefined)
    await queryClient
      .invalidateQueries({ queryKey: [...toolApprovalQueryKey(id), uid] })
      .catch(() => {})
    if (
      generation !== decisionGeneration ||
      approvalId() !== id ||
      auth.user()?.uid !== uid
    ) {
      focusRedrawn()
      return
    }
    const refreshed = refetchResult?.data
    if (refreshed && refreshed.status !== "pending") {
      syncToolApprovalCardState(queryClient, uid, refreshed)
      if (refreshed.status !== "applying") {
        setConfirmed(refreshed)
        // The card now renders its authoritative terminal outcome (rejected,
        // expired, applied, or failed) instead of stale actionable buttons.
        setDecisionError("")
      }
    }
    const refreshedStatus = refreshed?.status ?? row()?.status
    if (refreshedStatus && refreshedStatus !== "pending") {
      setDecidedHere(true)
      if (decision !== "reject") setApprovedHere(true)
    }
    releaseGate()
    setDeciding(null)
    flush()
    if (state() !== "pending") return
    setDecidedHere(false)
    if (refusal()?.toolChanged) markGuard.present()
    // The error, the answer or the note, whichever is on the card now.
    if (
      focusedCard &&
      !restoreFocusIfDropped(answerOnCard(), { preventScroll: true })
    )
      scheduleRestoreFocusIfDropped(answerOnCard, { preventScroll: true })
  }

  // Refresh Space switcher/settings caches when an approval reaches confirmed
  // completion ("applied"), including when the card remounts after the row was
  // applied while unmounted. Deduplicated per QueryClient + user + approval ID
  // so multiple or remounted cards do not refetch repeatedly.
  createEffect(
    () =>
      [state(), approvalId(), row()?.toolName, auth.user()?.uid ?? ""] as const,
    ([currentState, id, rowToolName, uid]) => {
      if (currentState !== "applied") return
      if (!id) return
      const toolName = rowToolName ?? props.proposal.spec.toolName
      if (!isSpaceMutationTool(toolName)) return
      let seen = invalidatedSpaceApprovals.get(queryClient)
      if (!seen) {
        seen = new Set()
        invalidatedSpaceApprovals.set(queryClient, seen)
      }
      const key = `${uid}:${id}`
      if (seen.has(key)) return
      seen.add(key)
      invalidateSpaceQueries(queryClient)
    }
  )

  // A decided approval has nothing left to edit. Its draft is dropped only
  // once the row says so (sent, not sent, expired or failed), never on a
  // pending refetch or a request that did not land.
  createEffect(
    () => [TERMINAL_STATES.has(state()), draftKey()] as const,
    ([terminal, key]) => {
      if (terminal && key && genUIDraftFor(key) !== undefined)
        clearGenUIDraft(key)
    }
  )

  // The buttons disappear once a decision lands; keep keyboard and screen
  // reader users on the outcome instead of dropping focus to the page.
  createEffect(
    () => [state(), decidedHere()] as const,
    ([current, decided]) => {
      if (decided && TERMINAL_STATES.has(current)) {
        // The status replaces the buttons in place, so it is already in
        // view; focusing must not scroll the feed (one scroll writer).
        queueMicrotask(() => statusRef?.focus({ preventScroll: true }))
      }
    }
  )

  // A chat message or an email the server describes (DITTO-2469). Until
  // the row loads, the envelope only picks the layout; what is shown stays
  // read-only and Send stays off until the server's copy arrives. A row
  // without a presentation (an older server) keeps the generic card.
  const chatPresentation = () => {
    const p = row()?.presentation
    return p?.kind === "connected_send" && CHAT_SEND_APPS[p.provider]
      ? p
      : undefined
  }
  const emailPresentation = () => {
    const p = row()?.presentation
    // Native email is Gmail only; any other provider keeps the generic card.
    return p?.kind === "email_send" && p.provider === "gmail" ? p : undefined
  }
  const tweetCardEnabled = useCachedFeature(FLAG_TWEET_CARD)
  const tweetPresentation = () => {
    const p = row()?.presentation
    return p?.kind === "tweet_send" && p.provider === "x" ? p : undefined
  }
  const envelopeTool = () => props.proposal.spec.toolName
  // The held call is a known send, whichever card draws it.
  const sendIntent = () => {
    const tool = row()?.toolName ?? envelopeTool()
    return (
      !!CHAT_SEND_TOOLS[tool] ||
      !!X_WRITE_TOOLS[tool] ||
      tool === "gmail_send" ||
      GROUPME_SENDS.has(tool)
    )
  }
  const preloadEmail = () => EMAIL_SEND_TOOLS[envelopeTool()]
  // Render TweetCard on a cloud ToolApprovalCard ONLY when the server
  // explicitly returned a `tweet_send` presentation for a held backend tool
  // and `tweet_card` is enabled. Proposal-only device-local X writes use
  // `x_write_proposal` / `TweetDraftCard` and execute on-device instead.
  const isTweetSend = () => tweetCardEnabled() && !!tweetPresentation()
  const isChatSend = () =>
    !!chatPresentation() || (!row() && !!CHAT_SEND_TOOLS[envelopeTool()])
  // Before the row loads, known email tools draw the calm email card rather
  // than flashing the generic fallback card; once the row loads (or if the
  // proposal is already expired/unavailable without a row), a missing email
  // presentation falls back to the generic card so its outcome copy stays visible.
  const isEmailSend = () =>
    !!emailPresentation() ||
    (state() === "loading" && !row() && !!preloadEmail())
  const envelopeText = () => {
    const raw = props.proposal.spec.arguments
    const text = raw?.text ?? raw?.message ?? raw?.title
    return typeof text === "string" ? text.trim() : ""
  }
  const sendChat = () => {
    const presentation = chatPresentation()
    const shown = presentation?.text ?? ""
    // A send that is no longer editable (the server says so on a refetch)
    // sends its own text: a kept draft from before would only be refused.
    // The draft stays stored; it is just not offered for this send.
    const typed = presentation?.editable ? draft() : undefined
    const trimmed = typed?.trim()
    // Only a real change travels; the server runs the draft otherwise.
    // Leading and trailing whitespace is not a change: every chat send
    // delivers strings.TrimSpace(text), and Approve transmits the exact
    // trimmed text shown on the card.
    void decide(
      "approve",
      trimmed !== undefined && trimmed !== shown.trim()
        ? { edits: { text: trimmed } }
        : {}
    )
  }
  const sendTweet = () => {
    const presentation = tweetPresentation()
    const shown = presentation?.text ?? ""
    const typed = presentation?.editable ? draft() : undefined
    const trimmed = typed?.trim()
    // X write actions NEVER pass `always: true` from cloud approvals — every
    // parked card requires an explicit tap; opt-in autonomous execution is
    // governed exclusively by the device-local X session policy.
    void decide(
      "approve",
      trimmed !== undefined && trimmed !== shown.trim()
        ? { edits: { text: trimmed } }
        : {}
    )
  }
  const sendEmail = (draft: EmailDraft) => {
    const presentation = emailPresentation()
    if (!presentation) return
    const edits = presentation.editable
      ? emailEdits(presentation, draft, presentation.editableFields ?? [])
      : {}
    // The sender the card showed travels even with no edit: the server pins
    // the email to it and refuses rather than send from another account.
    void decide("approve", {
      edits,
      expectedSender: presentation.sender?.trim() || undefined,
    })
  }
  const emailOutcome = (): EmailOutcome =>
    emailSendConfirmed(row()?.result) ? "sent" : "uncertain"

  // Emit a sent-receipt system notification once an approval decided here
  // settles as a confirmed Gmail send (including applying -> applied polling
  // and recovered responses after a lost network reply).
  createEffect(
    () =>
      [
        approvedHere(),
        state(),
        emailOutcome(),
        emailPresentation(),
        approvalId(),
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
        source: "tool",
        id,
        presentation,
        t,
      })
    }
  )

  const showButtons = () =>
    !isNonOwnerChatAppReadViewer() &&
    (state() === "pending" ||
      state() === "loading" ||
      state() === "approving" ||
      state() === "rejecting")

  useWaiting(() => state() === "pending")
  const canCollapse = createMemo(() => {
    const current = state()
    if (current === "rejected") return true
    if (current !== "applied") return false
    // Keep unconfirmed WhatsApp sends and pending/failed GroupMe deliveries
    // expanded so warnings, reference numbers, and retry/check actions stay visible.
    if (isWhatsAppSend() && !whatsAppSendConfirmed()) return false
    const outcome = delivery()
    if (outcome && outcome.status !== "delivered") return false
    return true
  })
  const collapse = createApprovalCollapse(
    canCollapse,
    () => `${auth.user()?.uid ?? ""}:${approvalId()}`
  )

  const refreshAfterStandingChange = () => {
    const id = approvalId()
    const uid = auth.user()?.uid
    if (uid) {
      void query.refetch().catch(() => {})
      void queryClient
        .invalidateQueries({ queryKey: [...toolApprovalQueryKey(id), uid] })
        .catch(() => {})
    }
  }

  const standingBar = () => (
    <Show when={!isXWrite()}>
      <StandingApprovalBar
        standing={() => row()?.standingApproval ?? undefined}
        onGrant={(opts) =>
          opts
            ? grantToolStandingApproval(approvalId(), opts)
            : grantToolStandingApproval(approvalId())
        }
        onChanged={refreshAfterStandingChange}
      />
    </Show>
  )

  // An approved message to another agent is a conversation, not a decided
  // permission: it draws as a thread under this turn with the agent's reply
  // (FB-128). It opens the moment Approve is tapped, so the request is never
  // replaced by a spinner card. Rejected, failed and undecided rows keep the
  // approval card.
  const agentDirectMessagingEnabled = useCachedFeature(
    FLAG_AGENT_DIRECT_MESSAGING
  )
  const agentHandoff = createMemo(() => {
    if (!agentDirectMessagingEnabled()) return null
    // A passkey-gated approval is still asking the person while "approving"
    // (known from the row, or a passkey the server asked for on Approve), so
    // its thread waits for the decision to land. Until the first Approve
    // request answers, the server may still ask for a passkey; it checks that
    // before it claims the row, so the thread opens once the server says the
    // row is applying (chat.card.updated, mirrored into the row) or the
    // request answers, never on the tap alone.
    const serverClaimed =
      row()?.status === "applying" ||
      hydratedCardState(auth.user()?.uid, toolApprovalCardKey(approvalId()))
        ?.status === "applying"
    const sending =
      state() === "approving" &&
      deciding() !== "reject" &&
      !!row() &&
      !row()?.requiresPasskey &&
      !provingPasskey() &&
      (!awaitingServerGate() || serverClaimed)
    return agentHandoffFromApproval(row(), { sending })
  })

  const chatOpenTarget = createMemo(() => {
    const pres = chatPresentation()
    const tool = row()?.toolName ?? envelopeTool()
    return resolveChatAppLink({
      provider: pres?.provider ?? CHAT_SEND_TOOLS[tool],
      toolName: tool,
      openTarget: pres?.openTarget,
      destinationKind: pres?.destinationKind,
      arguments: args(),
      result: row()?.result,
    })
  })

  return (
    <Show when={agentHandoff()} fallback={approvalCard()}>
      {(handoff) => (
        <AgentHandoffThread
          handoff={handoff()}
          id={approvalId()}
          setStatusRef={(el) => (statusRef = el)}
          footer={standingBar()}
        />
      )}
    </Show>
  )

  function approvalCard() {
    return (
      <Show
        when={isTweetSend()}
        fallback={
          <Show
            when={isChatSend()}
            fallback={
              <Show when={isEmailSend()} fallback={genericCard()}>
                <EmailSendApproval
                  approvalId={approvalId()}
                  state={state}
                  presentation={emailPresentation}
                  artifacts={row()?.arguments?.artifacts}
                  provider={() => preloadEmail()?.provider}
                  isReply={() => preloadEmail()?.isReply}
                  draft={emailDraft}
                  setDraft={setEmailDraft}
                  decisionError={decisionError}
                  refused={refused}
                  blocked={toolNotShown}
                  closedNotRun={closedNotRun}
                  outcome={emailOutcome}
                  search={(query, signal) =>
                    searchApprovalContacts(
                      { source: "tool", id: approvalId() },
                      query,
                      signal
                    )
                  }
                  onSend={sendEmail}
                  onDiscard={() => void decide("reject")}
                  onReload={() => void query.refetch()}
                  setStatusRef={(el) => (statusRef = el)}
                  footer={standingBar()}
                />
              </Show>
            }
          >
            <ChatSendApproval
              approvalId={approvalId()}
              state={state}
              presentation={chatPresentation}
              artifacts={row()?.arguments?.artifacts}
              provider={CHAT_SEND_TOOLS[envelopeTool()]}
              discordTargets={() =>
                args().source === "webhook" ? args().mentions : undefined
              }
              literalAtNames={() => args().literal_at_names === true}
              placeholderText={envelopeText}
              result={() => row()?.result}
              delivery={delivery}
              deliveryRef={deliveryRef}
              onCopyRef={() => void copyReference()}
              onRetryDelivery={
                isGroupMeSend() ? () => void retryDelivery() : undefined
              }
              retrying={retrying}
              checkingDelivery={() => query.isFetching}
              draft={draft}
              setDraft={setDraft}
              decisionError={decisionError}
              refused={refused}
              blocked={toolNotShown}
              closedNotRun={closedNotRun}
              onSend={sendChat}
              onDiscard={() => void decide("reject")}
              onReload={() => void query.refetch()}
              setStatusRef={(el) => (statusRef = el)}
              openTarget={chatOpenTarget}
              footer={standingBar()}
            />
          </Show>
        }
      >
        <TweetCard
          cardId={approvalId()}
          state={state}
          presentation={tweetPresentation}
          action={X_WRITE_TOOLS[envelopeTool()]}
          placeholderText={envelopeText}
          result={() => row()?.result}
          draft={draft}
          setDraft={setDraft}
          decisionError={decisionError}
          refused={refused}
          errorRef={deliveryRef}
          onCopyRef={() => void copyReference()}
          onSend={sendTweet}
          onDiscard={() => void decide("reject")}
          onReload={() => void query.refetch()}
          setStatusRef={(el) => (statusRef = el)}
        />
      </Show>
    )
  }

  function genericCard() {
    return (
      <Show
        when={
          row()?.toolName === "publish_artifact" &&
          row()?.surface === "chat" &&
          ["pending", "approving", "rejecting", "applied"].includes(state())
        }
        fallback={defaultApprovalCard()}
      >
        <PageLinkApproval
          approval={row()!}
          userId={auth.user()?.uid}
          state={state()}
          error={decisionError()}
          onApprove={() => void decide("approve")}
          onReject={() => void decide("reject")}
          setStatusRef={(el) => (statusRef = el)}
        />
      </Show>
    )
  }

  function defaultApprovalCard() {
    const decidedView = () => (
      <DecidedApprovalShell
        expanded={collapse.expanded}
        onToggle={collapse.toggle}
        dataToolApproval={approvalId()}
        dataDelivery={delivery()?.status}
        titleDataAttr
        icon={
          <Show
            when={state() === "applied"}
            fallback={
              <X size={16} class="text-muted-foreground" aria-hidden="true" />
            }
          >
            <Check size={16} class="text-muted-foreground" aria-hidden="true" />
          </Show>
        }
        title={title()}
        subtitle={appName()}
        statusRef={(el: HTMLElement) => (statusRef = el)}
        headerAction={<OpenInChatAppButton target={chatOpenTarget} compact />}
        footer={standingBar()}
        outcome={
          <Show
            when={delivery()?.status === "delivered"}
            fallback={
              <Show
                when={state() === "applied"}
                fallback={
                  <Show
                    when={isGitHubReview()}
                    fallback={<T>Rejected. Nothing was sent or changed.</T>}
                  >
                    <T>Draft discarded. Nothing was posted.</T>
                  </Show>
                }
              >
                <Show
                  when={isWhatsAppSend()}
                  fallback={
                    <Show
                      when={alwaysAllowed()}
                      fallback={
                        <Show
                          when={isGitHubReview()}
                          fallback={
                            <Show
                              when={isJobMemoryRow(row())}
                              fallback={
                                <T>
                                  Approved. Ditto is picking it up from here.
                                </T>
                              }
                            >
                              <T>Approved and done</T>
                            </Show>
                          }
                        >
                          {postedLabel()}
                        </Show>
                      }
                    >
                      <T>Always allowed. Ditto is picking it up from here.</T>
                    </Show>
                  }
                >
                  <T>WhatsApp message sent</T>
                </Show>
              </Show>
            }
          >
            <T>GroupMe message delivered</T>
          </Show>
        }
      >
        <Show when={jobMemory()}>
          {(request) => <JobMemoryRequestDetails request={request()} />}
        </Show>

        <Show when={rows().length > 0}>
          <dl class="min-w-0 max-w-full space-y-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
            <For each={rows()}>
              {(item) => (
                <div class="grid min-w-0 grid-cols-1 gap-x-2 gap-y-0.5 sm:grid-cols-[5.5rem_minmax(0,1fr)]">
                  <dt class="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {item.label}
                  </dt>
                  <ApprovalRowValue value={item.value} />
                </div>
              )}
            </For>
          </dl>
        </Show>

        <Show when={isGitHubReview() && githubReviewComments().length > 0}>
          <div
            class="mt-2 space-y-1.5 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs"
            data-testid="github-review-inline-comments"
          >
            <p class="font-medium text-muted-foreground">
              {githubReviewComments().length === 1
                ? t(msg("1 inline comment"))
                : t(msg("{{count}} inline comments"), {
                    count: githubReviewComments().length,
                  })}
            </p>
            <ul class="space-y-1.5">
              <For each={githubReviewComments()}>
                {(comment) => (
                  <li class="border-t border-border/60 pt-1.5 first:border-t-0 first:pt-0">
                    <div class="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                      {comment.path}:{comment.line}
                      <Show when={comment.side === "LEFT"}>{" (base)"}</Show>
                    </div>
                    <p class="mt-0.5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                      {comment.body}
                    </p>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        <Show
          when={isGitHubReview() && state() === "applied" && githubReviewUrl()}
        >
          {(url) => (
            <div class="mt-2">
              <a
                href={url()}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-xs font-medium text-primary underline underline-offset-2 hover:text-primary/80"
              >
                <T>View pull request on GitHub</T>
              </a>
            </div>
          )}
        </Show>

        <details
          class={
            rows().length > 0
              ? "mt-3 min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2"
              : "min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2"
          }
        >
          <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
            <T>Review details</T>
          </summary>
          <div
            tabindex="0"
            class="mt-2 max-h-48 max-w-full overflow-auto overscroll-contain rounded-sm [overflow-wrap:anywhere] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ReviewFields fields={valueFields(args(), t)} />
          </div>
        </details>
      </DecidedApprovalShell>
    )

    return (
      <Show when={!collapse.collapsible()} fallback={decidedView()}>
        <div
          class={`not-prose my-1.5 w-full min-w-0 max-w-full overflow-hidden rounded-lg border bg-card p-3 ${whatsAppApproved() || state() === "expired" ? "border-border" : "border-destructive/30"} ${state() === "expired" ? "opacity-60" : ""}`}
          data-tool-approval={approvalId()}
          data-approval-expired={state() === "expired" ? "" : undefined}
        >
          <div class="flex min-w-0 items-start gap-2.5">
            <Show
              when={
                whatsAppApproved() &&
                (whatsAppSendConfirmed() || delivery()?.status === "delivered")
              }
              fallback={
                <ShieldAlert
                  size={18}
                  class={`mt-0.5 shrink-0 ${whatsAppApproved() ? "text-muted-foreground" : "text-destructive"}`}
                  aria-hidden="true"
                />
              }
            >
              <Check
                size={18}
                class="mt-0.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Show>
            <div class="min-w-0 flex-1">
              <p
                class={`text-xs font-medium ${whatsAppApproved() || state() === "expired" ? "text-muted-foreground" : "text-destructive"}`}
              >
                <Show
                  when={whatsAppApproved()}
                  fallback={
                    <Show
                      when={state() === "expired"}
                      fallback={
                        <Show
                          when={isGitHubReview() && !isClosed()}
                          fallback={
                            <Show when={!isClosed()} fallback={<T>Closed</T>}>
                              <T>Approval required</T>
                            </Show>
                          }
                        >
                          <T>GitHub review draft</T>
                        </Show>
                      }
                    >
                      <T>Expired, older approval</T>
                    </Show>
                  }
                >
                  <T>Approved</T>
                </Show>
              </p>
              <h3
                class="mt-0.5 min-w-0 font-medium [overflow-wrap:anywhere]"
                data-tool-approval-title
              >
                {title()}
              </h3>
              <p class="mt-1 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                <Show
                  when={chatAppRead()}
                  fallback={
                    <Show
                      when={whatsAppApproved()}
                      fallback={
                        <>
                          <Show when={appName()}>
                            {(app) => (
                              <span class="font-medium">
                                {app()}
                                {isClosed() ? "" : " · "}
                              </span>
                            )}
                          </Show>
                          <Show
                            when={state() === "expired"}
                            fallback={
                              <Show when={!isClosed()}>
                                <Show
                                  when={isSend()}
                                  fallback={
                                    <Show
                                      when={
                                        props.fromDigest ||
                                        isJobMemoryRow(row())
                                      }
                                      fallback={
                                        <T>
                                          Ditto is waiting for your answer and
                                          continues once you decide.
                                        </T>
                                      }
                                    >
                                      <Show
                                        when={isJobMemoryRow(row())}
                                        fallback={
                                          <T>
                                            Review this request before deciding.
                                          </T>
                                        }
                                      >
                                        <T>
                                          A Ditto Code job is asking for this.
                                          Read it before you decide.
                                        </T>
                                      </Show>
                                    </Show>
                                  }
                                >
                                  <T>Ready for you to review and send.</T>
                                </Show>
                              </Show>
                            }
                          >
                            <T>
                              No longer waiting. Ask Ditto again if you still
                              want this.
                            </T>
                          </Show>
                        </>
                      }
                    >
                      <T>Approved for this message.</T>
                    </Show>
                  }
                >
                  {(info) => (
                    <span data-chat-app-read-summary>
                      <span class="font-medium">{info().spaceName} · </span>
                      <Show
                        when={isNonOwnerChatAppReadViewer()}
                        fallback={
                          <Show
                            when={isMemberTriggeredChatAppRead()}
                            fallback={t(
                              msg(
                                "Read-only access to your {{appName}} messages in this space. Sending, editing, reacting, and deleting always stay separately gated."
                              ),
                              { appName: info().appName }
                            )}
                          >
                            <>
                              <span class="font-medium">
                                {info().requesterName?.trim()
                                  ? t(msg("Requested by {{requester}} · "), {
                                      requester:
                                        info().requesterName?.trim() ?? "",
                                    })
                                  : t(msg("Requested by another member · "))}
                              </span>
                              {t(
                                msg(
                                  "Single read-only check of your {{appName}} messages in this space. Approving runs this request once without granting standing access."
                                ),
                                { appName: info().appName }
                              )}
                            </>
                          </Show>
                        }
                      >
                        {t(
                          msg(
                            "Waiting for the space owner to approve reading their {{appName}} messages."
                          ),
                          { appName: info().appName }
                        )}
                      </Show>
                    </span>
                  )}
                </Show>
              </p>
              <Show
                when={
                  state() === "pending" &&
                  sharingNote(
                    row()?.toolName ?? props.proposal.spec.toolName,
                    row()?.arguments ?? props.proposal.spec.arguments
                  )
                }
              >
                {(note) => (
                  <p
                    class="mt-1 text-sm text-muted-foreground"
                    data-testid="approval-sharing-note"
                  >
                    {t(note())}
                  </p>
                )}
              </Show>

              <Show when={jobMemory()}>
                {(request) => <JobMemoryRequestDetails request={request()} />}
              </Show>

              <Show when={rows().length > 0}>
                <dl class="mt-3 min-w-0 max-w-full space-y-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                  <For each={rows()}>
                    {(item) => (
                      <div class="grid min-w-0 grid-cols-1 gap-x-2 gap-y-0.5 sm:grid-cols-[5.5rem_minmax(0,1fr)]">
                        <dt class="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {item.label}
                        </dt>
                        <ApprovalRowValue value={item.value} />
                      </div>
                    )}
                  </For>
                </dl>
              </Show>

              <Show
                when={isGitHubReview() && githubReviewComments().length > 0}
              >
                <div
                  class="mt-2 space-y-1.5 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs"
                  data-testid="github-review-inline-comments"
                >
                  <p class="font-medium text-muted-foreground">
                    {githubReviewComments().length === 1
                      ? t(msg("1 inline comment"))
                      : t(msg("{{count}} inline comments"), {
                          count: githubReviewComments().length,
                        })}
                  </p>
                  <ul class="space-y-1.5">
                    <For each={githubReviewComments()}>
                      {(comment) => (
                        <li class="border-t border-border/60 pt-1.5 first:border-t-0 first:pt-0">
                          <div class="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                            {comment.path}:{comment.line}
                            <Show when={comment.side === "LEFT"}>
                              {" (base)"}
                            </Show>
                          </div>
                          <p class="mt-0.5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                            {comment.body}
                          </p>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>

              <Show
                when={
                  isGitHubReview() && state() === "applied" && githubReviewUrl()
                }
              >
                {(url) => (
                  <p class="mt-2 text-xs text-muted-foreground">
                    <a
                      href={url()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="underline underline-offset-2 hover:text-foreground"
                    >
                      <T>View pull request on GitHub</T>
                    </a>
                  </p>
                )}
              </Show>

              <details class="mt-3 min-w-0 max-w-full overflow-hidden rounded-md border border-border px-3 py-2">
                <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
                  <T>Review details</T>
                </summary>
                <div
                  tabindex="0"
                  class="mt-2 max-h-48 max-w-full overflow-auto overscroll-contain rounded-sm [overflow-wrap:anywhere] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ReviewFields fields={valueFields(args(), t)} />
                </div>
              </details>

              <Show
                when={
                  (state() === "pending" || state() === "loading") &&
                  !isNonOwnerChatAppReadViewer()
                }
              >
                <Show
                  when={row()?.requiresPasskey && isNativePlatform()}
                  fallback={
                    <p class="mt-2 text-xs text-muted-foreground">
                      <Show
                        when={chatAppRead()}
                        fallback={
                          <Show
                            when={isGitHubReview()}
                            fallback={
                              <T>Nothing happens unless you tap Approve.</T>
                            }
                          >
                            <T>
                              Nothing has been posted. Editing discards this
                              draft and moves the text to your composer for a
                              new confirmation.
                            </T>
                          </Show>
                        }
                      >
                        <Show
                          when={isMemberTriggeredChatAppRead()}
                          fallback={
                            <T>
                              Nothing is read unless you choose Allow once or
                              Always approve.
                            </T>
                          }
                        >
                          <T>Nothing is read unless you choose Allow once.</T>
                        </Show>
                      </Show>
                    </p>
                  }
                >
                  <p class="mt-2 text-xs text-muted-foreground">
                    <T>
                      Passkey required. Approve this purchase on{" "}
                      <a
                        href="https://assistant.heyditto.ai"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="underline underline-offset-2 hover:text-foreground"
                      >
                        heyditto.ai
                      </a>{" "}
                      or in Ditto Desktop.
                    </T>
                  </p>
                </Show>
              </Show>

              <Show when={state() === "pending" && jobMemoryUnreadable()}>
                <p class="mt-2 text-xs text-destructive" role="alert">
                  <T>
                    Couldn't load the text of this request, so it can't be
                    approved. You can still decline it.
                  </T>
                </p>
              </Show>

              <Show
                when={state() === "pending" && !githubReviewDetailsComplete()}
              >
                <p class="mt-2 text-xs text-destructive" role="alert">
                  <T>
                    Couldn't load the full review details. This review can't be
                    approved.
                  </T>
                </p>
              </Show>

              <Show when={isGitHubReview() && state() === "approving"}>
                <p class="mt-2 text-xs text-muted-foreground" role="status">
                  <T>
                    If confirmation takes a while, check the pull request on
                    GitHub before trying again.
                  </T>
                </p>
              </Show>

              <Show when={reopenedNotice()}>
                {(notice) => (
                  <div
                    data-tool-approval-feedback
                    tabindex="-1"
                    class="mt-2 rounded-md border border-border bg-muted/50 p-3 text-sm text-foreground [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
                    data-testid="tool-approval-notice"
                    data-tool-approval-reason
                  >
                    <div
                      role={
                        answerNotice() || decisionError() ? undefined : "alert"
                      }
                    >
                      {notice()}
                    </div>
                    <Show when={currentToolHost()}>
                      {(host) => (
                        <p class="m-0 mt-2 text-xs text-muted-foreground">
                          <T>Address now</T>:{" "}
                          <bdi dir="ltr" class="font-mono text-foreground">
                            {host()}
                          </bdi>
                        </p>
                      )}
                    </Show>
                    <Show when={currentToolDescription()}>
                      {(description) => (
                        <details class="mt-1 text-xs text-muted-foreground">
                          <summary class="cursor-pointer rounded-sm py-3 focus-visible:outline-2 focus-visible:outline-ring sm:py-2">
                            <T>What the tool says about itself now</T>
                          </summary>
                          <div
                            role="group"
                            aria-label={t(
                              msg("What the tool says about itself now")
                            )}
                            tabindex="0"
                            dir="auto"
                            class="max-h-60 overflow-y-auto overscroll-contain rounded-sm whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {description()}
                          </div>
                        </details>
                      )}
                    </Show>
                  </div>
                )}
              </Show>

              <Show when={answerNotice()}>
                {(answer) => (
                  <p
                    data-tool-approval-feedback
                    tabindex="-1"
                    class="m-0 mt-2 rounded-md border border-border bg-muted/50 p-3 text-sm text-foreground [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
                    role={decisionError() ? undefined : "alert"}
                  >
                    {answer()}
                  </p>
                )}
              </Show>
              <Show when={state() === "pending" && toolNotShown()}>
                <Button
                  size="sm"
                  variant="outline"
                  class="mt-2 min-h-11 sm:min-h-9"
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  <T>Reload</T>
                </Button>
              </Show>

              <Show when={decisionError() && state() === "pending"}>
                <p
                  data-tool-approval-feedback
                  tabindex="-1"
                  class="mt-2 rounded-sm text-xs text-destructive [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
                  role="alert"
                >
                  {decisionError()}
                </p>
              </Show>

              <Show when={state() === "failed" && !delivery()}>
                <p class="mt-2 text-xs text-destructive" role="alert">
                  <Show
                    when={isGitHubReview() && !closedNotice()}
                    fallback={
                      closedNotice() ?? (
                        <T>The approved action could not be completed.</T>
                      )
                    }
                  >
                    <Show
                      when={githubReviewNotSent()}
                      fallback={
                        <T>
                          Couldn't confirm whether GitHub received this review.
                          Check the pull request before trying again.
                        </T>
                      }
                    >
                      <T>
                        This review was not sent. Check the pull request and
                        connection, then request a new approval.
                      </T>
                    </Show>
                  </Show>
                </p>
                <Show
                  when={
                    !githubReviewNotSent() && !closedNotice() && row()?.error
                  }
                >
                  {(detail) => (
                    <p class="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {detail()}
                    </p>
                  )}
                </Show>
              </Show>

              <div class="mt-3 flex flex-wrap gap-2" aria-live="polite">
                <Show when={showButtons()}>
                  <Button
                    size="sm"
                    variant="destructive"
                    class="min-h-11 sm:min-h-9"
                    onClick={() => void decide("approve")}
                    disabled={
                      state() !== "pending" ||
                      !githubReviewDetailsComplete() ||
                      jobMemoryUnreadable() ||
                      toolNotShown()
                    }
                  >
                    <Show
                      when={state() === "approving" && deciding() !== "always"}
                      fallback={
                        <Show
                          when={chatAppRead()}
                          fallback={
                            <Show
                              when={isSend()}
                              fallback={
                                <Show
                                  when={
                                    isGitHubReview() &&
                                    githubReviewDetailsComplete()
                                  }
                                  fallback={
                                    <Show
                                      when={isGitHubReview()}
                                      fallback={<T>Approve</T>}
                                    >
                                      <Show
                                        when={row()}
                                        fallback={<T>Loading review…</T>}
                                      >
                                        <T>Review unavailable</T>
                                      </Show>
                                    </Show>
                                  }
                                >
                                  {reviewAction()}
                                </Show>
                              }
                            >
                              <T>Send</T>
                            </Show>
                          }
                        >
                          <T>Allow once</T>
                        </Show>
                      }
                    >
                      <Loader2
                        size={14}
                        class="animate-spin"
                        aria-hidden="true"
                      />{" "}
                      <Show
                        when={isWhatsAppSend()}
                        fallback={
                          <Show
                            when={isGroupMeSend()}
                            fallback={
                              <Show
                                when={isGitHubReview()}
                                fallback={<T>Running…</T>}
                              >
                                <T>Posting…</T>
                              </Show>
                            }
                          >
                            <T>Sending GroupMe message…</T>
                          </Show>
                        }
                      >
                        <T>Sending WhatsApp message…</T>
                      </Show>
                    </Show>
                  </Button>
                  <Show
                    when={
                      isGitHubReview() &&
                      githubReviewDetailsComplete() &&
                      compose &&
                      activePersonalPRThreadId()
                    }
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      class="min-h-11"
                      disabled={state() !== "pending" || !!compose?.message()}
                      onClick={() => void editReview()}
                    >
                      <T>Edit draft</T>
                    </Button>
                  </Show>
                  <Show when={offersAlwaysAllow()}>
                    <Button
                      size="sm"
                      variant="outline"
                      class="min-h-11 sm:min-h-9"
                      onClick={() => setReviewAlways(true)}
                      disabled={state() !== "pending" || toolNotShown()}
                      data-tool-approval-always
                    >
                      <Show
                        when={deciding() === "always"}
                        fallback={<T>Always approve</T>}
                      >
                        <Loader2
                          size={14}
                          class="animate-spin"
                          aria-hidden="true"
                        />{" "}
                        <T>Running…</T>
                      </Show>
                    </Button>
                    <Show
                      when={
                        reviewAlways() &&
                        state() === "pending" &&
                        !toolNotShown()
                      }
                    >
                      <div class="w-full space-y-2 rounded-md border p-3 text-sm">
                        <Show
                          when={row()?.chatAppRead}
                          fallback={
                            <>
                              <p>
                                <T>
                                  Run now and skip this prompt for future
                                  matching calls in this space.
                                </T>
                              </p>
                              <p class="[overflow-wrap:anywhere]">
                                {row()?.standingApproval?.scopeSummary ||
                                  row()?.standingApproval?.actionLabel ||
                                  row()?.toolName}{" "}
                                {row()?.standingApproval?.targetLabel}
                              </p>
                              <p>
                                <T>
                                  Review or revoke in Settings → Standing
                                  approvals.
                                </T>
                              </p>
                            </>
                          }
                        >
                          {(read) => (
                            <p>
                              <T>
                                Allow future reads without asking for this app
                                in this space.
                              </T>{" "}
                              {read().appName} · {read().spaceName}
                            </p>
                          )}
                        </Show>
                        <Button size="sm" onClick={() => void decide("always")}>
                          <T>Confirm always approve</T>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setReviewAlways(false)}
                        >
                          <T>Cancel</T>
                        </Button>
                      </div>
                    </Show>
                  </Show>
                  <Button
                    size="sm"
                    variant="outline"
                    class="min-h-11 sm:min-h-9"
                    onClick={() => void decide("reject")}
                    disabled={state() !== "pending"}
                  >
                    <Show
                      when={state() === "rejecting"}
                      fallback={
                        <>
                          <X size={14} aria-hidden="true" />{" "}
                          <Show
                            when={isGitHubReview()}
                            fallback={<T>Reject</T>}
                          >
                            <T>Discard draft</T>
                          </Show>
                        </>
                      }
                    >
                      <Loader2
                        size={14}
                        class="animate-spin"
                        aria-hidden="true"
                      />
                      <span class="sr-only">
                        <T>Rejecting…</T>
                      </span>
                    </Show>
                  </Button>
                  <Show when={localComputerId()}>
                    <Button
                      size="sm"
                      variant="outline"
                      class="min-h-11 gap-1.5 sm:min-h-9"
                      data-testid="tool-approval-watch-live"
                      onClick={openLocalComputerLiveView}
                    >
                      <Monitor size={14} aria-hidden="true" />
                      <T>Watch live</T>
                    </Button>
                  </Show>
                </Show>
                <OpenInChatAppButton target={chatOpenTarget} />

                <Show when={state() === "load-error"}>
                  <span class="text-sm text-muted-foreground">
                    <T>Couldn't load this request.</T>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    class="min-h-11 sm:min-h-9"
                    onClick={() => void query.refetch()}
                  >
                    <T>Try again</T>
                  </Button>
                </Show>

                <Show
                  when={
                    state() === "unavailable" && !isNonOwnerChatAppReadViewer()
                  }
                >
                  <span class="text-sm text-muted-foreground">
                    <T>Only the account owner can approve this request.</T>
                  </span>
                </Show>

                <Show when={TERMINAL_STATES.has(state()) && delivery()}>
                  {(outcome) => (
                    <div
                      ref={(el: HTMLElement) => (statusRef = el)}
                      tabindex="-1"
                      data-delivery={outcome().status}
                      class="flex w-full flex-col gap-2 rounded-sm text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Show when={outcome().status === "delivered"}>
                        <span class="flex items-center gap-1 text-muted-foreground">
                          <Check size={14} aria-hidden="true" />
                          <T>GroupMe message delivered</T>
                        </span>
                      </Show>
                      <Show when={outcome().status === "pending"}>
                        <span class="flex items-start gap-1 text-muted-foreground">
                          <ShieldAlert
                            size={14}
                            class="mt-0.5 shrink-0"
                            aria-hidden="true"
                          />
                          <T>
                            Delivery not confirmed yet. Check the GroupMe
                            conversation before sending again.
                          </T>
                        </span>
                        <div>
                          <Button
                            size="sm"
                            variant="outline"
                            class="min-h-11 sm:min-h-9"
                            disabled={query.isFetching}
                            onClick={() => void query.refetch()}
                          >
                            <Show
                              when={query.isFetching}
                              fallback={<T>Check again</T>}
                            >
                              <Loader2
                                size={14}
                                class="animate-spin"
                                aria-hidden="true"
                              />{" "}
                              <T>Checking…</T>
                            </Show>
                          </Button>
                        </div>
                      </Show>
                      <Show when={outcome().status === "failed"}>
                        <span
                          class="flex items-start gap-1 text-destructive"
                          role="alert"
                        >
                          <X
                            size={14}
                            class="mt-0.5 shrink-0"
                            aria-hidden="true"
                          />
                          <T>
                            GroupMe didn't deliver this message. Nothing was
                            sent.
                          </T>
                        </span>
                        <Show when={deliveryRef()}>
                          {(ref) => (
                            <span class="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                              <T>Reference</T>{" "}
                              <code class="break-all font-mono">{ref()}</code>
                              <button
                                type="button"
                                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6 sm:min-w-6"
                                aria-label={t(msg("Copy reference"))}
                                onClick={() => void copyReference()}
                              >
                                <Copy size={12} aria-hidden="true" />
                              </button>
                            </span>
                          )}
                        </Show>
                        <div>
                          <Button
                            size="sm"
                            variant="outline"
                            class="min-h-11 sm:min-h-9"
                            disabled={retrying()}
                            onClick={() => void retryDelivery()}
                          >
                            <Show
                              when={retrying()}
                              fallback={
                                <>
                                  <RotateCcw size={14} aria-hidden="true" />{" "}
                                  <T>Try again</T>
                                </>
                              }
                            >
                              <Loader2
                                size={14}
                                class="animate-spin"
                                aria-hidden="true"
                              />{" "}
                              <T>Asking Ditto…</T>
                            </Show>
                          </Button>
                        </div>
                      </Show>
                    </div>
                  )}
                </Show>

                <Show when={TERMINAL_STATES.has(state()) && !delivery()}>
                  <span
                    ref={(el: HTMLElement) => (statusRef = el)}
                    tabindex="-1"
                    data-tool-approval-settled
                    class="flex items-center gap-1 rounded-sm text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Show
                      when={state() === "applied"}
                      fallback={
                        <>
                          <Show
                            when={closedNotice() && outcomeUnknown()}
                            fallback={
                              <X
                                size={14}
                                class="shrink-0"
                                aria-hidden="true"
                              />
                            }
                          >
                            <ShieldAlert
                              size={14}
                              class="shrink-0"
                              aria-hidden="true"
                            />
                          </Show>
                          {state() === "rejected" ? (
                            <Show
                              when={isGitHubReview()}
                              fallback={
                                <T>Rejected. Nothing was sent or changed.</T>
                              }
                            >
                              <T>Draft discarded. Nothing was posted.</T>
                            </Show>
                          ) : state() === "expired" ? (
                            <T>
                              Expired, older approval. Nothing was sent or
                              changed.
                            </T>
                          ) : closedNotice() ? (
                            <Show
                              when={outcomeUnknown()}
                              fallback={<T>Closed. Nothing was run.</T>}
                            >
                              <T>The outcome is unknown</T>
                            </Show>
                          ) : githubReviewNotSent() ? (
                            <T>Review not sent</T>
                          ) : isGitHubReview() ? (
                            <T>Review outcome unconfirmed — check GitHub</T>
                          ) : (
                            <T>The action failed and was not retried</T>
                          )}
                        </>
                      }
                    >
                      <Show
                        when={!isWhatsAppSend() || whatsAppSendConfirmed()}
                        fallback={<ShieldAlert size={14} aria-hidden="true" />}
                      >
                        <Check size={14} aria-hidden="true" />
                      </Show>
                      <Show
                        when={isWhatsAppSend()}
                        fallback={
                          <Show
                            when={alwaysAllowed()}
                            fallback={
                              <Show
                                when={isGitHubReview()}
                                fallback={
                                  <Show
                                    when={isJobMemoryRow(row())}
                                    fallback={
                                      <T>
                                        Approved. Ditto is picking it up from
                                        here.
                                      </T>
                                    }
                                  >
                                    <T>Approved and done</T>
                                  </Show>
                                }
                              >
                                {postedLabel()}
                              </Show>
                            }
                          >
                            <T>
                              Always allowed. Ditto is picking it up from here.
                            </T>
                          </Show>
                        }
                      >
                        <Show
                          when={whatsAppSendConfirmed()}
                          fallback={
                            <T>
                              Delivery not confirmed. Check the conversation
                              before sending again.
                            </T>
                          }
                        >
                          <T>WhatsApp message sent</T>
                        </Show>
                      </Show>
                    </Show>
                  </span>
                </Show>
              </div>
            </div>
          </div>
          {standingBar()}
        </div>
      </Show>
    )
  }
}

// Mirrors backend core.IsOperationRunnerTool: a tool that runs whichever
// operation its arguments name (HighLevel's execute_operation).
/** What an approval that lets other people in gives them, or undefined. */
function sharingNote(
  toolName: string | undefined,
  args: Record<string, unknown> | null | undefined
) {
  switch (toolName) {
    case "share_mcp_server_with_space":
      return msg(
        "Members of that Space can use this connection through your account, even if they have no access to it themselves. To undo it, choose Revoke next to it in Spaces & sharing."
      )
    case "share_mcp_server_with_teammate":
      return msg(
        "This teammate can use the connection through your account once they accept, even if they have no access to it themselves. You can stop sharing it at any time."
      )
    case "set_space_sharing":
      // Turning it off lets nobody in.
      if (args?.publicSubscriptionsEnabled === false) return
      return msg(
        "If this is your personal Space, it includes chat history saved from apps you've connected."
      )
  }
}

function isOperationRunnerTool(toolName: string | undefined): boolean {
  const name = toolName ?? ""
  const i = name.lastIndexOf("__")
  return (i >= 0 ? name.slice(i + 2) : name) === "execute_operation"
}

// Mirrors backend core.OperationArgument: the operation a recorded call names
// under an operation key (operation / operationId / operationName, any case,
// "_" and "-" ignored), or "" when it names none or two different ones. Any
// other argument — a subject line, a note — never counts.
function rowOperation(args: Record<string, unknown> | undefined): string {
  let found = ""
  for (const [key, value] of Object.entries(args ?? {})) {
    const normalized = key.toLowerCase().replace(/[_-]/g, "")
    if (
      normalized !== "operation" &&
      normalized !== "operationid" &&
      normalized !== "operationname"
    )
      continue
    const op = typeof value === "string" ? value.trim() : ""
    if (!op || (found && found !== op)) return ""
    found = op
  }
  return found
}
