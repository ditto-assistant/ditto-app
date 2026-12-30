import { workflowCompletionHref } from "@/lib/workflowCompletion"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  snapshot,
  untrack,
} from "solid-js"
import { useMutation, useQuery } from "@tanstack/solid-query"
import {
  clearNotifications,
  dismissNotification,
  type FileNotification,
  getNotificationPreferences,
  getUnreadNotificationCount,
  type InboxRow,
  InboxRowSchema,
  listNotifications,
  markAllRead,
  markNotificationRead,
  normalizeInboxRow,
  putNotificationPreferences,
} from "@/api/notifications"
import {
  listDecidableToolApprovals,
  type ToolApproval,
} from "@/api/toolApprovals"
import { msg, type TranslateFn, useAppLocale, type useT } from "@/i18n"
import {
  closedToolApprovalText,
  OUTCOME_UNKNOWN,
  reopenedToolApprovalText,
  settledToolApprovalAlert,
} from "@/components/chat-message/toolApprovalNotices"
import { useAuth } from "@/hooks/useAuth"
import { isJobMemoryRow } from "@/lib/jobMemoryRequest"
import { notificationGraphId } from "@/lib/notificationPresence"
import { queryData } from "@/lib/queryData"
import { getActiveAuth } from "@/lib/firebase"
import { queryClient } from "@/lib/queryClient"
import { refreshAgentDirectoryHeads } from "@/hooks/useChatAgentDirectory"
import { setErrorInboxSink } from "@/lib/errors/errorInbox"
import { notifyError } from "@/lib/errors/notifyError"
import { DittoHTTPError } from "@/types/errors"
import {
  canDismissNotification,
  errorDetailFromMetadata,
  fileSuggestionTargetFromNotification,
  getNotification,
  isWorkflowFailure,
  keyCreditFromMetadata,
  kindFromServerKind,
  type Notification,
  notificationScopeUserId,
  removeClearableNotifications,
  removeNotification,
  replaceServerNotifications,
  setNotificationReadSync,
} from "@/components/notifications/notificationList"
import type { ApprovalReview } from "@/components/notifications/approvalReview"

/**
 * The durable half of the v2 notification center.
 *
 * The center's store (notificationList.ts) is an in-memory feed fed by Gen UI
 * cards and live socket frames. That is fine for something you are looking at,
 * and useless for the case this feature exists for: an agent finished, a friend
 * asked to connect, a merge is waiting — and you were not in the app. This hook
 * is what makes those survive a reload and follow you between devices.
 *
 * Everything here is gated on the `notifications` flag. With the flag off, no
 * query runs, no read-sync is installed, and the store behaves exactly as it
 * did before — which is the whole prod-safety story on the client side.
 */

export const notificationInboxKey = ["notifications", "inbox"] as const
/**
 * The approvals this person can still answer. Separate from the inbox because
 * it answers a different question: the inbox says what happened, this says what
 * is still open.
 */
export const decidableApprovalsKey = ["toolApprovals", "decidable"] as const
const notificationPreferencesKey = ["notifications", "preferences"] as const

/**
 * Retired preference keys that may still exist in stored backend rows from
 * older clients. Ignored on read and never treated as enabled.
 */
export const RETIRED_NOTIFICATION_PREFERENCE_KINDS: ReadonlySet<string> =
  new Set(["app_updates"])

/**
 * Strip retired preference keys so stored rows from older releases never leak
 * into client state or break settings rendering.
 */
export function normalizeNotificationPreferences(
  preferences: Record<string, boolean> | undefined
): Record<string, boolean> {
  if (!preferences) return {}
  const cleaned: Record<string, boolean> = {}
  for (const [kind, value] of Object.entries(preferences)) {
    if (RETIRED_NOTIFICATION_PREFERENCE_KINDS.has(kind)) continue
    cleaned[kind] = value
  }
  return cleaned
}

/** The kinds the settings UI exposes, in the order it lists them. */
export const NOTIFICATION_KINDS = [
  {
    kind: "connector_reconnect_required",
    label: "App reconnections",
    hint: "When an app needs you to reconnect.",
  },
  {
    kind: "turn_completed",
    label: "Replies",
    hint: "When a message finishes while you're somewhere else.",
  },
  {
    // An OPT-IN preference rather than a kind: the backend reads it with an
    // absent-row default of OFF, so a workflow started from a chat that stops
    // on a question only notifies (as workflow_needs_you) once this is on.
    kind: "workflow_needs_you_in_chat",
    label: "Workflow questions in chats",
    hint: "When a workflow you started in a chat stops to ask you something. Off unless you turn it on.",
    defaultEnabled: false,
  },
  {
    kind: "agent_job_awaiting_approval",
    label: "Agent tasks awaiting approval",
    hint: "A Ditto Code plan is ready for your review.",
  },
  {
    kind: "agent_job_completed",
    label: "Agent tasks finished",
    hint: "A Ditto Code task completed.",
  },
  {
    kind: "agent_job_failed",
    label: "Agent tasks failed",
    hint: "A Ditto Code task stopped with an error.",
  },
  {
    kind: "workflow_run_finished",
    label: "Workflow runs",
    hint: "A scheduled workflow finished a run.",
  },
  {
    kind: "workflow_needs_you",
    label: "Workflows waiting on you",
    hint: "A workflow stopped to ask you a question or for your approval.",
  },
  {
    kind: "workflow_paused",
    label: "Workflows paused",
    hint: "When your workflows and event hooks pause because credits ran out or a spending limit was reached.",
  },
  {
    // A preference key for the email that goes with workflow_paused, so either
    // one can be off without the other.
    kind: "workflow_paused_email",
    label: "Workflows paused, by email",
    hint: "An email with the steps to get your workflows running again.",
  },
  {
    kind: "workflow_draft_ready",
    label: "Workflow drafts",
    hint: "A workflow made from one of your chats is ready to review.",
  },
  {
    kind: "friend_request",
    label: "Friend requests",
    hint: "Someone asked to connect.",
  },
  {
    kind: "friend_accepted",
    label: "Friend requests accepted",
    hint: "Someone accepted your request.",
  },
  {
    kind: "file_shared",
    label: "Files shared with you",
    hint: "Someone shared a file.",
  },
  {
    kind: "folder_merge_suggested",
    label: "File organization",
    hint: "Ditto found a way to tidy your files.",
  },
  {
    kind: "memory_merge_pending",
    label: "Memory merges",
    hint: "Duplicate memories are waiting for a decision.",
  },
  {
    kind: "graph_transfer_requested",
    label: "Workspace transfers",
    hint: "Someone offered you ownership of a workspace.",
  },
  {
    kind: "tool_approval_requested",
    label: "Tool approvals",
    hint: "A tool that changes or deletes things is waiting for you.",
  },
  {
    kind: "agent_transfer_requested",
    label: "Agent transfers",
    hint: "Someone offered you ownership of an agent.",
  },
  {
    kind: "feedback_status_changed",
    label: "Feedback updates",
    hint: "When the Ditto team starts on or fixes something you reported.",
  },
  {
    kind: "error",
    label: "Errors",
    hint: "Problems Ditto ran into, kept so you can look at them later.",
  },
] as const

/**
 * Whether this row is an approval this person can still answer.
 *
 * Exported because it is the rule, not a detail: a notification is written once
 * when a call parks and is never rewritten, so "still answerable" is only ever
 * the intersection of the inbox with the server's open queue. `decidable ===
 * null` (not resolved yet) is treated as not answerable, so a settled approval
 * never renders live buttons even for one frame.
 */
export function isDecidableApproval(
  row: ReturnType<typeof normalizeInboxRow>,
  decidable: ReadonlySet<string> | null
): boolean {
  if (row.resourceType !== "tool_approval" || !row.resourceId) return false
  return !!decidable && decidable.has(row.resourceId)
}

/**
 * Turn a durable row into a store entry. `read` carries the server's read
 * state, which is what keeps the badge honest across devices: a row read on
 * another device arrives already `read` and never lights the bell here.
 */
function toStoreEntry(
  row: ReturnType<typeof normalizeInboxRow>,
  userId: string,
  decidable: ReadonlySet<string> | null,
  decidableById?: ReadonlyMap<string, ToolApproval> | null
): Notification {
  const approval = isDecidableApproval(row, decidable)
  const workflowQuestion =
    row.kind === "workflow_needs_you" &&
    row.actionable &&
    row.resourceType === "recipe_run" &&
    row.resourceId &&
    row.stepRunId &&
    typeof row.metadata.recipeId === "string" &&
    row.metadata.recipeId
      ? {
          recipeId: row.metadata.recipeId,
          runId: row.resourceId,
          stepRunId: row.stepRunId,
          pairId:
            typeof row.metadata.pairId === "string"
              ? row.metadata.pairId
              : undefined,
        }
      : undefined
  return {
    id: `srv:${row.notificationId}`,
    workflowQuestion,
    actionable:
      row.resourceType === "tool_approval"
        ? decidable === null
          ? undefined
          : approval
        : (row.actionable ??
          (row.kind === "workflow_needs_you" ? false : undefined)),
    serverId: row.notificationId,
    serverKind: row.kind || row.type,
    kind: kindFromServerKind(row.kind || row.type),
    title: row.title || "Notification",
    body: row.body,
    // Old alerts can still carry a /chat/... link to a moved or deleted
    // conversation. The only safe chat destination is the live thread below.
    href:
      row.kind === "workflow_needs_you" &&
      row.resourceType === "recipe_run" &&
      row.resourceId &&
      typeof row.metadata.recipeId === "string" &&
      row.metadata.recipeId
        ? `/ai/workflows?r=${encodeURIComponent(row.metadata.recipeId)}&run=${encodeURIComponent(row.resourceId)}`
        : workflowCompletionHref(row) || row.href || undefined,
    taskTarget:
      userId && row.resourceType === "agent_job" && row.resourceId
        ? { jobId: row.resourceId, userId, kgID: row.kgId }
        : undefined,
    // The backend deliberately emits one notification for a graph-scoped
    // batch, not one per proposal. The review destination therefore fetches
    // the CURRENT pending batch for this exact graph when the row is opened.
    fileSuggestionTarget: fileSuggestionTargetFromNotification(row),
    severity: row.severity,
    groupKey: row.groupKey || undefined,
    workflowFailed: isWorkflowFailure(row) || undefined,
    // An approval row is answerable in place, which is the whole reason it is
    // in the inbox: the person who can allow the call is usually not at the
    // machine that made it.
    //
    // But only while it is STILL answerable. The notification is written once,
    // when the call parks, and nothing rewrites it when the approval is decided
    // — so this is set only for ids the server currently reports as pending and
    // decidable by this person. Without that intersection the pane kept
    // offering Allow and "Don't run" on approvals that were already applied,
    // including ones a colleague answered in the console, and clicking them
    // produced a 409.
    //
    // `decidable === null` means the set has not resolved yet. Treated as "not
    // answerable" rather than "answerable": a button that appears and then
    // 409s is worse than one that appears a moment later, and both queries
    // settle together anyway.
    approvalId: approval ? row.resourceId : undefined,
    approvalTool:
      row.resourceType === "tool_approval"
        ? ((row.metadata?.toolName as string | undefined) ?? "")
        : undefined,
    approvalChat:
      // Personal Main has an id here too: an empty one is an unknown space.
      approval && row.kgId
        ? {
            graphId: notificationGraphId(row.kgId, userId),
            sessionId: row.agentId || "main",
          }
        : undefined,
    approvalRequiresPasskey:
      approval && decidableById?.get(row.resourceId)?.requiresPasskey
        ? true
        : undefined,
    approvalCanGrantScoped:
      approval && decidableById?.get(row.resourceId)?.canGrantScoped
        ? true
        : undefined,
    approvalComputerName:
      decidableById?.get(row.resourceId)?.computerName ||
      (row.metadata?.computerName as string | undefined) ||
      undefined,
    approvalActionClass:
      decidableById?.get(row.resourceId)?.computerActionClass ||
      (row.metadata?.actionClass as string | undefined) ||
      undefined,
    approvalTargetApp:
      decidableById?.get(row.resourceId)?.computerTargetApp ||
      (row.metadata?.targetApp as string | undefined) ||
      undefined,
    approvalTargetOrigin:
      decidableById?.get(row.resourceId)?.computerTargetOrigin ||
      (row.metadata?.targetOrigin as string | undefined) ||
      undefined,
    threadKey:
      row.agentId || row.kgId
        ? `${notificationGraphId(row.kgId, userId)}:${row.agentId}`
        : undefined,
    // A turn notification is ABOUT a conversation, so the row should open it.
    // Only set when there is a session to open — a file share carries an
    // agentId too, but it means the sharer's session, which the recipient
    // cannot navigate to.
    thread:
      (row.kind === "turn_completed" || workflowQuestion?.pairId) && row.agentId
        ? {
            graphId: notificationGraphId(row.kgId, userId),
            sessionId: row.agentId,
          }
        : undefined,
    // An error entry opens its own detail — what went wrong, where, and the
    // reference — rather than navigating anywhere.
    error:
      (row.kind || row.type) === "error"
        ? errorDetailFromMetadata(row.metadata, row.resourceId)
        : undefined,
    keyCredit: keyCreditFromMetadata(row.kind || row.type, row.metadata),
    timestamp: row.createdAt
      ? Date.parse(row.createdAt) || Date.now()
      : Date.now(),
    read: row.read,
  }
}

// The code a request closed with, per account. Its alert is written once, so the
// list read afterwards doesn't say it.
const MAX_CLOSED_APPROVALS = 50
const closedApprovals = new Map<string, string>()
const closedKey = (uid: string, approvalId: string) => `${uid}\n${approvalId}`
const [closedVersion, setClosedVersion] = createSignal(0, { ownedWrite: true })

/**
 * Whether this person was told that nobody knows if the call ran. Then a row
 * that still says "pending" is an old one: only an end state settles it.
 */
export function outcomeIsUnknown(
  uid: string | undefined,
  approvalId: string | undefined
): boolean {
  closedVersion()
  return (
    !!uid &&
    !!approvalId &&
    closedApprovals.get(closedKey(uid, approvalId)) === OUTCOME_UNKNOWN
  )
}

export function resetClosedApprovalsForTest(): void {
  closedApprovals.clear()
  setClosedVersion((version) => version + 1)
}

/** An answer closed this request: it says why, and can't be decided any more. */
export function closeListedApproval(
  approvalId: string,
  code: string,
  uid = notificationScopeUserId()
): void {
  closedApprovals.delete(closedKey(uid, approvalId))
  closedApprovals.set(closedKey(uid, approvalId), code)
  for (const oldest of closedApprovals.keys()) {
    if (closedApprovals.size <= MAX_CLOSED_APPROVALS) break
    closedApprovals.delete(oldest)
  }
  setClosedVersion((version) => version + 1)
  // The list still has it until it is read again, and so has a read that is
  // under way.
  void queryClient.cancelQueries(
    { queryKey: [...decidableApprovalsKey, uid] },
    { silent: true, revert: false }
  )
  queryClient.setQueryData<ToolApproval[]>(
    [...decidableApprovalsKey, uid],
    (listed) => listed?.filter((approval) => approval.id !== approvalId)
  )
}

const callArguments = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : value === undefined || value === null
      ? {}
      : { value }

/** What the row shows of an open call, detached from the query's cache. */
const approvalReview = (approval: ToolApproval): ApprovalReview => ({
  toolName: approval.toolName,
  toolTitle: approval.toolTitle,
  summary: approval.summary,
  arguments: callArguments(snapshot(approval.arguments)),
  presentation: snapshot(approval.presentation),
  requestedBy: snapshot(approval.requestedBy),
  surface: approval.surface,
  endpointId: approval.endpointId,
  computerName: approval.computerName,
  computerTargetApp: approval.computerTargetApp,
  computerTargetOrigin: approval.computerTargetOrigin,
  createdAt: approval.createdAt,
  expiresAt: approval.expiresAt,
})

/** Join durable alerts to the caller's live approval queue. The server page
 * contains recent alerts plus open decisions, but a person may have muted
 * alerts entirely. Project those approvals through the same action guards. */
export function inboxEntries(
  rows: InboxRow[],
  uid: string,
  approvals: ToolApproval[] | undefined,
  t: ReturnType<typeof useT>
): Notification[] {
  // The endpoint also lists already-approved calls awaiting a separate
  // confirmation. Those must never get a second Allow button here.
  const openById = approvals
    ? new Map(
        approvals
          .filter((approval) => approval.status === "pending")
          .map((approval) => [approval.id, approval])
      )
    : null
  const open = openById ? new Set(openById.keys()) : null
  const result: Notification[] = []
  // An open approval as the server lists it. One that opened again says why and
  // is approved on its card, which shows what changed.
  const asListed = (
    entry: Notification,
    approvalId: string | null | undefined
  ): Notification => {
    const approval = openById?.get(approvalId ?? "")
    const unknown = untrack(() =>
      outcomeIsUnknown(uid, approvalId ?? undefined)
    )
    if (!approval || !entry.approvalId || unknown) {
      const code = closedApprovals.get(closedKey(uid, approvalId ?? ""))
      const body = closedToolApprovalText(t, code)
      if (body)
        return {
          ...entry,
          body,
          approvalNotice: body,
          approvalId: undefined,
          actionable: false,
          done: true,
          outcomeUnknown: unknown || undefined,
        }
      // Until the open requests have been read, this one may still be waiting.
      return entry.kind === "tool_approval" && entry.actionable === false
        ? { ...entry, ...settledToolApprovalAlert(t, entry) }
        : entry
    }
    const listed: Notification = {
      ...entry,
      approval: approvalReview(approval),
      approvalInChat: approval.surface === "chat",
      approvedAfterReading: isJobMemoryRow(approval) || undefined,
      // The list names the exact chat. An alert may have to guess it.
      approvalChat: approval.chat
        ? {
            graphId: notificationGraphId(approval.chat.graphId, uid),
            sessionId: approval.chat.sessionId,
          }
        : entry.approvalChat,
    }
    const body = reopenedToolApprovalText(t, approval)
    return body
      ? {
          ...listed,
          body,
          approvalNotice: body,
          approvedOnCardOnly: true,
        }
      : { ...listed, approvalMark: approval.shownMark ?? undefined }
  }
  for (const row of rows) {
    const entry = toStoreEntry(normalizeInboxRow(row), uid, open, openById)
    if (entry.approvalId) open?.delete(entry.approvalId)
    result.push(
      asListed(
        entry,
        row.resourceType === "tool_approval" ? row.resourceId : undefined
      )
    )
  }
  for (const id of open ?? []) {
    const approval = openById?.get(id)
    if (!approval) continue
    const row = InboxRowSchema.parse({
      id: `pending:approval:${id}`,
      type: "tool_approval_requested",
      resourceType: "tool_approval",
      resourceId: id,
      read: true,
      title: t(msg("Review {{tool}}"), {
        tool: approval.toolTitle || approval.toolName,
      }),
      body: approval.summary || approval.computerName || approval.toolName,
      createdAt: approval.createdAt,
      metadata: { toolName: approval.toolName, severity: "warning" },
    })
    result.push(
      asListed(toStoreEntry(normalizeInboxRow(row), uid, open, openById), id)
    )
  }
  return result
}

// The shell owns the queries. The list can still render without a provider
// and must not announce "caught up" while either queue is unavailable.
const [inboxStatus, setInboxStatus] = createSignal<
  "pending" | "ready" | "error"
>("ready")
export { inboxStatus }

const INBOX_PAGE_SIZE = 50
/** Pages the inbox query reads. Grows only while the full view is open. */
let inboxPages = 1
const [hasOlderNotifications, setHasOlderNotifications] = createSignal(false)
const [olderNotificationsStatus, setOlderNotificationsStatus] = createSignal<
  "idle" | "loading" | "error"
>("idle")
export { hasOlderNotifications, olderNotificationsStatus }

/** The server rows the list shows, and the time of the newest one. */
let loadedInbox = { ids: new Set<string>(), through: "" }

function rememberLoadedInbox(rows: InboxRow[]): void {
  let through = ""
  for (const row of rows) {
    // An open decision is dated by its own work, not by the alert's row.
    if (!row.actionable && row.createdAt > through) through = row.createdAt
  }
  loadedInbox = { ids: new Set(rows.map((row) => row.id)), through }
}

type InboxSnapshot = {
  items: InboxRow[]
  nextBefore: string
  olderUnread: number
  requestedAt: number
}

/**
 * Read every loaded page again, so a poll keeps the older pages and still
 * drops rows dismissed on another device.
 */
async function fetchInbox(uid: string): Promise<InboxSnapshot> {
  // `requestedAt` lets the store keep rows that reached it (a socket frame,
  // a just-filed error) after this request left, which this list cannot
  // contain yet (DITTO-3823).
  const requestedAt = Date.now()
  const pages = inboxPages
  const rows = new Map<string, InboxRow>()
  let nextBefore = ""
  for (let page = 0; page < pages; page += 1) {
    const list = await listNotifications(INBOX_PAGE_SIZE, nextBefore)
    for (const row of list.items) {
      // Page one also carries older rows that still need a decision. Keep that
      // copy: only it says the decision is open.
      if (!rows.has(row.id)) rows.set(row.id, row)
    }
    nextBefore = list.nextBefore
    if (!nextBefore) break
  }
  const items = [...rows.values()]
  let olderUnread = 0
  if (nextBefore) {
    const loadedUnread = items.filter(
      (row) => !row.read && !row.readAt && !row.id.startsWith("pending:")
    ).length
    try {
      const { count } = await getUnreadNotificationCount()
      olderUnread = Math.max(0, count - loadedUnread)
    } catch (error) {
      // The list is still good. Keep the last known remainder instead of
      // making the badge drop and come back.
      console.error("Failed to count unread notifications:", error)
      olderUnread =
        queryClient.getQueryData<InboxSnapshot>([...notificationInboxKey, uid])
          ?.olderUnread ?? 0
    }
  }
  return { items, nextBefore, olderUnread, requestedAt }
}

/** Load the next page of older notifications into the list. */
export async function loadOlderNotifications(): Promise<void> {
  if (untrack(olderNotificationsStatus) === "loading") return
  setOlderNotificationsStatus("loading")
  inboxPages += 1
  try {
    await queryClient.refetchQueries(
      { queryKey: notificationInboxKey, type: "active" },
      { throwOnError: true }
    )
    setOlderNotificationsStatus("idle")
  } catch (error) {
    console.error("Failed to load older notifications:", error)
    inboxPages = Math.max(1, inboxPages - 1)
    setOlderNotificationsStatus("error")
  }
}

/** Closing the full view goes back to polling the newest page only. */
export function forgetOlderNotifications(): void {
  inboxPages = 1
  setOlderNotificationsStatus("idle")
}

/**
 * Loads the durable feed into the notification store and installs the
 * read-sync the store calls when entries are marked seen.
 *
 * Mount this ONCE, high in the authenticated shell. It is a side-effecting
 * hook, not a data accessor: it consumes cache snapshots inside a `createEffect`
 * without reading the query's async data proxy, so it cannot suspend the app-wide
 * boundary — which is the documented hazard for an always-mounted reader.
 */
export function useNotificationInbox() {
  const { t, locale } = useAppLocale()
  const { user: authUser } = useAuth()

  const query = useQuery(() => ({
    queryKey: [...notificationInboxKey, authUser()?.uid ?? ""],
    queryFn: () => fetchInbox(authUser()?.uid ?? ""),
    enabled: !!authUser()?.uid,
    // Decisions can expire or be answered elsewhere without another alert.
    staleTime: 0,
    refetchInterval: (q) =>
      q.state.data?.items.some((row) => row.actionable) ? 15_000 : 60_000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  }))

  // Which held calls are still open. Deliberately its own query rather than a
  // field on the inbox row: the durable notification is written once and never
  // rewritten, so "is this still waiting for me" can only be answered by the
  // approvals queue. Same cadence as the inbox — the socket delivers new parks
  // instantly and a decision invalidates both, so this poll is the backstop.
  const decidable = useQuery(() => ({
    queryKey: [...decidableApprovalsKey, authUser()?.uid ?? ""],
    queryFn: () => listDecidableToolApprovals(),
    enabled: !!authUser()?.uid,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.length ? 15_000 : 60_000),
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  }))

  createEffect(
    () =>
      query.isError || decidable.isError
        ? "error"
        : query.isPending || decidable.isPending
          ? "pending"
          : "ready",
    (state) => {
      setInboxStatus(state)
    }
  )

  const markRead = useMutation(() => ({
    mutationFn: async ({
      serverIds,
      everything,
    }: {
      serverIds: string[]
      everything: boolean
    }) => {
      // read-all is one request instead of N; worth the branch because opening
      // the bell on a busy account otherwise fires a dozen POSTs at once.
      if (everything || serverIds.length > 5) {
        await markAllRead()
        return
      }
      await Promise.all(
        serverIds.map((id) =>
          markNotificationRead(id).catch((error) => {
            // One failed mark must not abandon the rest: the badge is already
            // optimistically cleared and the next fetch reconciles.
            console.error("Failed to mark notification read:", error)
          })
        )
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: notificationInboxKey })
    },
  }))

  // Cache rows retain snapshot identity; Solid Query's reconciled data proxy
  // does not. Subscribe and read from the same source so socket refreshes cannot
  // be skipped or compared against an observer that has not caught up yet.
  const [revision, setRevision] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })
  onCleanup(
    queryClient.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      if (
        (key[0] === notificationInboxKey[0] &&
          key[1] === notificationInboxKey[1]) ||
        (key[0] === decidableApprovalsKey[0] &&
          key[1] === decidableApprovalsKey[1])
      ) {
        setRevision((value) => value + 1)
      }
    })
  )
  let appliedRows: typeof query.data | undefined
  let appliedDecidable: typeof decidable.data | undefined
  let appliedUid = ""
  let appliedLocale = ""
  let appliedClosed = 0
  // Installed by an effect (not during setup) so the store write lands outside
  // an owned scope, and only while signed in: a signed-out session must not
  // send read requests for rows still in the store.
  createEffect(
    () => authUser()?.uid ?? "",
    (uid) => {
      if (!uid) {
        setNotificationReadSync(null)
        return
      }
      setNotificationReadSync((serverIds, options) =>
        markRead.mutate({ serverIds, everything: !!options?.everything })
      )
      return () => {
        setNotificationReadSync(null)
        forgetOlderNotifications()
      }
    }
  )

  // Errors the app toasts are filed into the durable inbox for the signed-in
  // account.
  createEffect(
    () => authUser()?.uid ?? "",
    (uid) => {
      if (!uid) {
        setErrorInboxSink(null)
        return
      }
      setErrorInboxSink({
        toEntry: (row) => toStoreEntry(normalizeInboxRow(row), uid, null),
        refresh: refreshNotificationInbox,
      })
      return () => {
        setErrorInboxSink(null)
      }
    }
  )

  createEffect(
    () => {
      revision()
      const uid = authUser()?.uid ?? ""
      const inboxKey = [...notificationInboxKey, uid]
      return {
        // The sentences in the list are the app's own. A language is chosen
        // before its texts are loaded, so one of them is read here too.
        language: `${locale()} ${t(msg("Closed"))}`,
        closed: closedVersion(),
        success: queryClient.getQueryState(inboxKey)?.status === "success",
        uid,
        inboxData: queryClient.getQueryData<typeof query.data>(inboxKey),
        decidableData: queryClient.getQueryData<typeof decidable.data>([
          ...decidableApprovalsKey,
          uid,
        ]),
      }
    },
    ({ success, uid, inboxData, decidableData, language, closed }) => {
      // Another account, or signed out: the last one's history is not ours.
      if (!inboxData) {
        setHasOlderNotifications(false)
        rememberLoadedInbox([])
      }
      if (!success) return
      // Invalidating either query can re-run this effect with the same settled
      // snapshot. Reapplying that old list would erase a socket row and its peek
      // while the post-frame refetch is still in flight.
      if (
        inboxData === appliedRows &&
        decidableData === appliedDecidable &&
        uid === appliedUid &&
        language === appliedLocale &&
        closed === appliedClosed
      )
        return
      appliedRows = inboxData
      appliedDecidable = decidableData
      appliedUid = uid
      appliedLocale = language
      appliedClosed = closed
      const rows = inboxData?.items ?? []
      rememberLoadedInbox(rows)
      // null until the approvals query has EVER resolved, which keeps a settled
      // approval from rendering answerable for the moment before it does. Both
      // queries are enabled together, so this window is one request long.
      //
      // Keyed on `.data`, not `.isSuccess`: `isSuccess` means "the last fetch
      // succeeded", and TanStack keeps the previous data while flipping status to
      // "error". So a single failed background poll would flip this to null and
      // strip Allow / "Don't run" off approvals that are genuinely pending, with
      // no error shown, until the next successful refetch up to five minutes
      // later. Keeping the last known answer is both the honest reading and what
      // this repo's stability contract asks for — settled content stays mounted
      // when a background refresh fails (docs/ui-stability-ci.md).
      replaceServerNotifications(
        inboxEntries(rows, uid, decidableData, t),
        // A snapshot persisted before requestedAt existed is of unknown age:
        // treat it as older than anything that arrived since (0).
        {
          requestedAt: inboxData?.requestedAt ?? 0,
          olderUnread: inboxData?.olderUnread ?? 0,
        }
      )
      setHasOlderNotifications(!!inboxData?.nextBefore)
    }
  )

  return query
}

/**
 * Pull the durable list again. Call this when a realtime `notification` frame
 * lands: the frame puts the row in the store immediately, but a refetch that
 * was ALREADY IN FLIGHT when the row was written resolves without it, and
 * `replaceServerNotifications` would then wipe it back out — a notification
 * that appears and then vanishes for up to a poll interval. Re-fetching after
 * the write closes that window.
 */
export function refreshNotificationInbox(): void {
  void refetchNotificationInbox()
}

/** `refreshNotificationInbox`, resolving once the mounted inbox has refetched. */
function refetchNotificationInbox(): Promise<void> {
  const inbox = queryClient.invalidateQueries({
    queryKey: notificationInboxKey,
  })
  // The open-approvals set too: a decision does not change the notification
  // row at all, only whether it is still answerable, so invalidating the inbox
  // alone would re-render the same live buttons on a settled approval.
  void queryClient.invalidateQueries({ queryKey: decidableApprovalsKey })
  // And the agent pane's "needs you" counts: a park or a decision moves them,
  // and the agent that parked a call is the one that was just active, so the
  // directory's first page is enough.
  void refreshAgentDirectoryHeads(queryClient)
  return inbox
}

/**
 * Refresh the inbox and return one row from `uid`'s page in the realtime
 * frame's shape, or undefined when that page does not hold it. A redacted
 * device push carries only the row's id, so this is where its sender and text
 * come from. Only the receiving account's page is read: account switching
 * keeps the other accounts' pages in the cache.
 */
export async function refreshInboxNotification(
  id: string,
  uid: string
): Promise<FileNotification | undefined> {
  const queryKey = [...notificationInboxKey, uid]
  const findRow = (page: { items?: InboxRow[] } | undefined) =>
    page?.items?.find((item) => item.id === id)

  await refetchNotificationInbox().catch(() => undefined)
  let row = findRow(queryClient.getQueryData(queryKey))
  // Invalidating only refetches a page something is watching. At a cold start
  // the push can beat the inbox to its first subscription, so ask for the page
  // directly. The request carries the signed-in account's token, so never make
  // it under another account's key.
  if (!row && getActiveAuth().currentUser?.uid === uid) {
    row = findRow(
      await queryClient
        .fetchQuery({
          queryKey,
          queryFn: () => fetchInbox(uid),
          staleTime: 0,
        })
        .catch(() => undefined)
    )
  }
  return row ? normalizeInboxRow(row) : undefined
}

/**
 * Dismiss one durable notification: optimistic removal, then the DELETE.
 *
 * A plain function rather than a mutation hook on purpose. Dismiss has no
 * pending or error UI — the row is simply gone — so the only thing a hook
 * would add is a QueryClientProvider requirement on the notification panel,
 * which is otherwise a presentational component that renders standalone in
 * tests. The module-level `queryClient` handles the invalidate without one.
 */
export function dismissInboxNotification(
  ...rendered: readonly Notification[]
): void {
  const dismissed = rendered
    .filter(({ id, serverId }) => {
      // The same-account click can outlive its page of history. Honor that
      // dismissal unless a newer row now protects a live decision.
      const current = getNotification(id)
      return (
        !!serverId &&
        id === `srv:${serverId}` &&
        (!current || canDismissNotification(current))
      )
    })
    .filter(canDismissNotification)
  if (dismissed.length === 0) return
  for (const entry of dismissed) removeNotification(entry.id)
  void Promise.all(
    dismissed.map((entry) => dismissNotification(entry.serverId!))
  )
    .catch((error) => {
      // The row is already gone from the UI. A failed DELETE means the next
      // fetch will bring it back, which is the honest outcome — better than
      // pretending it was dismissed when the server disagrees.
      console.error("Failed to dismiss notification:", error)
    })
    .finally(() => {
      void queryClient.invalidateQueries({ queryKey: notificationInboxKey })
    })
}

/**
 * Clear all: optimistic removal, then one DELETE for the loaded list and the
 * pages behind it. A row that arrived over the socket since that list was read
 * is newer than its cutoff, so it is dismissed by id.
 */
export function clearInboxNotifications(t: TranslateFn): void {
  const { ids, through } = loadedInbox
  const cleared = removeClearableNotifications()
  const arrivedSince = cleared.flatMap(({ serverId }) =>
    serverId && !ids.has(serverId) ? [serverId] : []
  )
  void Promise.all([
    ...(through ? [clearNotifications(through)] : []),
    ...arrivedSince.map((id) =>
      dismissNotification(id).catch((error) => {
        // The bulk clear can reach a row first when its time is in range.
        if (!(error instanceof DittoHTTPError && error.status === 404))
          throw error
      })
    ),
  ])
    // The refetch below brings back whatever the server still has.
    .catch((error) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't clear notifications")),
      })
    })
    .finally(() => {
      void queryClient.invalidateQueries({ queryKey: notificationInboxKey })
    })
}

/**
 * Whether a notification preference is on. The server returns only explicit
 * rows, so an absent one takes the kind's default: on for the per-kind mutes,
 * off for an opt-in (`defaultEnabled: false`), matching how the backend reads
 * each.
 */
export function resolveNotificationPreference(
  preferences: Record<string, boolean>,
  kind: string
): boolean {
  if (RETIRED_NOTIFICATION_PREFERENCE_KINDS.has(kind)) return false
  const explicit = preferences[kind]
  if (explicit !== undefined) return explicit
  const entry = NOTIFICATION_KINDS.find((item) => item.kind === kind)
  return !(entry && "defaultEnabled" in entry && entry.defaultEnabled === false)
}

/**
 * Per-kind mutes. The server returns ONLY explicit rows, so `isEnabled`
 * resolves the documented default (absent = enabled, or off for an opt-in)
 * here rather than expecting the server to enumerate every kind.
 */
export function useNotificationPreferences() {
  const { user: authUser } = useAuth()

  const query = useQuery(() => ({
    queryKey: [...notificationPreferencesKey, authUser()?.uid ?? ""],
    queryFn: () => getNotificationPreferences(),
    enabled: !!authUser()?.uid,
    staleTime: 60_000,
  }))

  // Guarded at the source: a derived accessor reading `.data` suspends at the
  // CONSUMER's call site, inheriting whatever boundary it sits under. Guarding
  // here means every consumer is safe without knowing to be.
  const preferences = createMemo<Record<string, boolean>>(() =>
    normalizeNotificationPreferences(queryData(query)?.preferences)
  )

  const isEnabled = (kind: string): boolean =>
    resolveNotificationPreference(preferences(), kind)

  const update = useMutation(() => ({
    mutationFn: (next: Record<string, boolean>) =>
      putNotificationPreferences(next),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: notificationPreferencesKey,
      })
    },
  }))

  return { query, preferences, isEnabled, update }
}
