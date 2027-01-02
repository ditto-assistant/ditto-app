import { workflowCompletionHref } from "@/lib/workflowCompletion"
import { createMemo, createSignal, untrack } from "solid-js"
import { notificationEventData } from "@/api/notifications"
import { safeNotificationHref } from "@/lib/nativeNotificationNavigation"
import { onAccountStorageForgotten } from "@/lib/accountStorage"
import { parseUrl } from "@/lib/parseUrl"
import { plainText } from "@/lib/plainText"
import type { AgentTaskTarget } from "@/hooks/useAgentTaskNavigation"
import {
  isVisibleNotificationThread,
  nativeNotificationAppIsActive,
  notificationGraphId,
  setVisibleNotificationThread,
} from "@/lib/notificationPresence"
import type { JSX } from "@solidjs/web"
import type { ApprovalReview } from "./approvalReview"

/**
 * The v2 notification center's store. One in-memory feed the bell, the
 * flush-top popover, and the full-screen surface all read.
 *
 * Sources (v1, kept deliberately simple — see the Aug 28 meeting decision):
 * - Gen UI cards that need a decision, pushed by ChatFeed's collector.
 * - Live `notification` and `agent.job` events riding the existing chat
 *   WebSocket user topic (the same pipeline agent_job_realtime.go already
 *   publishes on) — no new transport or table.
 *
 * Read state is per-browser (localStorage), scoped by user id. Cross-device
 * read sync is an explicit later step, not a prerequisite.
 */
export type NotificationKind =
  | "gen_ui"
  | "agent_job"
  // A workflow run paused waiting for the user to approve a gated action. It
  // makes no progress until they act, so it is the one kind that is genuinely
  // blocking rather than informational.
  | "workflow"
  | "friend"
  | "share"
  | "memory"
  | "mcp"
  // A destructive tool call is waiting for the user to allow or refuse it. Like
  // "workflow" this is blocking rather than informational — nothing happens
  // until they act — but it is answered IN the row rather than by navigating
  // somewhere, so the panel needs to tell the two apart.
  | "tool_approval"
  // An error the app showed as a toast. The toast is gone in seconds; this is
  // the copy the person can come back to and act on (see errorInbox.ts).
  | "error"
  // The Ditto team started working on, fixed, or closed (with a note)
  // feedback the person filed. Taps open the report in Settings ▸ Feedback.
  | "feedback"
  | "system"

/**
 * Map a server notification `kind` onto the icon/grouping bucket the panel
 * renders. The server's vocabulary is finer-grained than the panel's on
 * purpose — it needs one mute key per event type, the panel needs one icon per
 * family — and an unrecognized kind degrades to "system" rather than
 * disappearing.
 */
/**
 * A notification body as the one line a row or toast shows. Bodies carry the
 * message preview verbatim, so markdown and TeX ("Ditto replied" to a math
 * question) arrive as source; the transcript renders them, these surfaces
 * cannot (DITTO-1792).
 */
export function notificationPreviewText(
  entry: Pick<Notification, "body" | "serverKind">
): string {
  // Only server rows quote a message. Local toast copy is written for its
  // surface and may break lines on purpose.
  if (!entry.serverKind) return entry.body
  // A code-only body flattens to nothing; never fall back to its raw fence.
  return (
    plainText(entry.body, 280) ||
    entry.body
      .replace(/```[\s\S]*?(?:```|$)/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 280)
  )
}

export function kindFromServerKind(kind: string): NotificationKind {
  switch (kind) {
    case "agent_job_awaiting_approval":
    case "agent_job_completed":
    case "agent_job_failed":
    case "turn_completed":
    case "workflow_run_finished":
      return "agent_job"
    // A parked run is blocking: it makes no progress until the user approves,
    // so it gets its own kind rather than falling through to system noise.
    case "workflow":
    // The inbox copy of the same thing: a run stopped on a question or an
    // approval. It is what a phone is told about.
    case "workflow_needs_you":
    // A workflow drafted from a chat is kept and waiting to be reviewed. It
    // is about a workflow, so it shares the icon; it does not block anything.
    case "workflow_draft_ready":
    case "workflow_paused":
      return "workflow"
    case "friend_request":
    case "friend_accepted":
      return "friend"
    case "file_shared":
    case "graph_transfer_requested":
    case "agent_transfer_requested":
      return "share"
    case "folder_merge_suggested":
    case "memory_merge_pending":
      return "memory"
    case "connector_reconnect_required":
    case "mcp_cleanup_suggested":
      return "mcp"
    case "tool_approval_requested":
      return "tool_approval"
    case "error":
      return "error"
    case "feedback_status_changed":
      return "feedback"
    default:
      return "system"
  }
}

export type Notification = {
  id: string
  kind: NotificationKind
  title: string
  body: string
  timestamp: number
  /** Open this Gen UI card (modal, resolved by uiId at tap time). */
  cardUI?: string
  /** The message that holds the card, in the chat named by `thread`. */
  cardPairId?: string
  /** Navigate here when tapped (kinds without a card). */
  href?: string
  /**
   * A direct action the row performs instead of navigating.
   *
   * `apply_update` activates a waiting app update. It lives here so an update
   * the user deferred stays findable in the notification center rather than
   * disappearing with the toast — deferring must be cheap, but it must not
   * mean "never mention it again".
   */
  action?: "apply_update"
  /** Exact task destination for completed/failed agent-job notifications. */
  taskTarget?: AgentTaskTarget
  /** Graph-scoped batch of pending file-organization proposals to review. */
  fileSuggestionTarget?: { kgID: string }
  /** Read is independent of whether an underlying decision has been resolved. */
  read?: boolean
  /** Live decision state, independent of the alert's read or dismiss state. */
  actionable?: boolean
  /**
   * Shared by entries about one ongoing thing (a workflow's runs). The list
   * shows the newest of them only.
   */
  groupKey?: string
  /** A workflow run that failed: something to read, not a question. */
  workflowFailed?: boolean
  /** Set only for a live ask matched to the exact waiting step by the inbox. */
  workflowQuestion?: {
    recipeId: string
    runId: string
    stepRunId: string
    pairId?: string
  }
  /** True once the underlying thing no longer needs the user. */
  done?: boolean
  /** Local feedback uses the same drawer as durable events. */
  feedback?: NotificationFeedback
  /** Opens the installed release in the drawer. */
  releaseNotesVersion?: string
  /**
   * Set for entries backed by a `user_notifications` row. Its presence is what
   * makes read-state DURABLE and cross-device: marking such an entry seen also
   * POSTs `/notifications/{id}/read`, so opening the bell on your laptop
   * clears the badge on your phone. Local-only entries (Gen UI cards) have no
   * id and keep the per-browser localStorage read state.
   */
  serverId?: string
  /** The server's fine-grained kind, for filtering and per-kind mutes. */
  serverKind?: string
  /**
   * `${graphId}:${sessionId}` for entries about one conversation. Compared
   * against the thread on screen to decide whether the user already saw this.
   */
  threadKey?: string
  /**
   * The conversation this entry is about, for the row's tap target. Kept as
   * its own fields rather than parsed back out of threadKey: a graph id can
   * contain a colon, so splitting that string is not safe.
   */
  thread?: { graphId: string; sessionId: string }
  severity?: "info" | "warning" | "critical"
  /**
   * "inbox" files the entry (unread, badged) without peeking over the page.
   * For standing conditions the person didn't just cause, like an app that
   * needs reconnecting: they belong in the bell, not across the chat.
   */
  presentation?: "peek" | "inbox"
  /**
   * The gated tool call this row is asking about. Its presence is what makes
   * the row answerable in place: approve and decline are rendered inline
   * because sending someone elsewhere to answer a blocking question is how a
   * queue stops getting cleared.
   */
  approvalId?: string
  /** What the call would do and who asked, while it can be answered. */
  approval?: ApprovalReview
  /** Why an open request was not run, or has to be looked at again. */
  approvalNotice?: string
  /** The tool being asked about, for the row's buttons and confirmation copy. */
  approvalTool?: string
  /** True when approving this row requires a WebAuthn passkey ceremony. */
  approvalRequiresPasskey?: boolean
  /** The mark of the approval's row, sent back when it is allowed here. */
  approvalMark?: string
  /** Set while the call can only be approved on its card in the chat. */
  approvedOnCardOnly?: boolean
  /** Approving needs its text on the screen: the row opens the card. */
  approvedAfterReading?: boolean
  /** Whether the call was held in a chat, so that a card there asks for it. */
  approvalInChat?: boolean
  /** Nobody knows whether the approved call ran, so the person has to check. */
  outcomeUnknown?: boolean
  /** The chat it waits in, as far as known. */
  approvalChat?: { graphId: string; sessionId: string }
  /** Local computer approval metadata (DITTO-3258). */
  approvalCanGrantScoped?: boolean
  approvalComputerName?: string
  approvalActionClass?: string
  approvalTargetApp?: string
  approvalTargetOrigin?: string
  /**
   * Set on error entries: the client-safe facts behind the row's detail view
   * and its buttons. Never raw error text — only what the toast could show.
   */
  error?: NotificationError
  /** The person's own provider key ran out of credit (DITTO-4622). */
  keyCredit?: NotificationKeyCredit
}

export type NotificationKeyCredit = {
  /** The provider's page for adding credit. Unset when it has none to link. */
  creditUrl?: string
}

/** The credit pages the server may link (backend keystorage.go, CreditURL). */
const CREDIT_PAGE_HOSTS: ReadonlySet<string> = new Set([
  "openrouter.ai",
  "platform.openai.com",
  "platform.claude.com",
])

function knownCreditUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const url = parseUrl(value)
  // `host` includes a port, and an origin alone would hide a user name.
  return url?.protocol === "https:" &&
    CREDIT_PAGE_HOSTS.has(url.host) &&
    !url.username &&
    !url.password
    ? url.href
    : undefined
}

/** Set for the out-of-credit kind only, with its link to a known credit page. */
export function keyCreditFromMetadata(
  serverKind: string,
  metadata: Record<string, unknown> | undefined
): NotificationKeyCredit | undefined {
  if (serverKind !== "provider_key_out_of_credit") return undefined
  return { creditUrl: knownCreditUrl(metadata?.creditUrl) }
}

export type NotificationFeedback = {
  status: "loading" | "success" | "error" | "info" | "warning"
  retention: "transient" | "history"
  /** Preview lifetime. Expiry never resolves an outstanding operation. */
  duration: number
  dismissible: boolean
  actions?: readonly {
    id: string
    label: string
    pendingLabel?: string
    role: "primary" | "secondary"
  }[]
  progress?: number
}

/** Functions and JSX stay in this account's memory, never in persisted rows. */
export type NotificationRuntime = {
  actions?: Record<string, (event: MouseEvent) => unknown>
  content?: { title?: JSX.Element; description?: JSX.Element }
  onDismiss?: () => void
  onAutoClose?: () => void
}

/**
 * What an error entry keeps. Mirrors the server's error-entry metadata
 * (backend pkg/services/notifications/error_inbox.go): the machine fields the
 * app classified the error with, where it happened and the reference. The
 * title and message live on the entry itself.
 */
export type NotificationError = {
  /** The error reference; what the team looks up. */
  ref?: string
  code?: string
  /** The go-kit errs action the entry's primary button performs. */
  action?: string
  /** The app surface it happened on ("Chats › rename"). */
  where?: string
  status?: number
  /** Nothing the user can do fixes it: offer Send feedback. */
  reportable: boolean
  retryable: boolean
}

/**
 * Read an error entry's facts from a notification's string metadata. Every
 * field is optional on the wire; `fallbackRef` is the row's resource id, which
 * carries the ref even for a producer that did not echo it in metadata.
 */
export function errorDetailFromMetadata(
  metadata: Record<string, unknown> | undefined,
  fallbackRef?: string
): NotificationError {
  const meta = metadata ?? {}
  const str = (key: string): string | undefined => {
    const value = meta[key]
    return typeof value === "string" && value !== "" ? value : undefined
  }
  const status = Number(str("status"))
  return {
    ref: str("ref") ?? (fallbackRef || undefined),
    code: str("code"),
    action: str("action"),
    where: str("where"),
    status: Number.isFinite(status) && status > 0 ? status : undefined,
    reportable: str("reportable") === "true",
    retryable: str("retryable") === "true",
  }
}

/** Failures and questions share a server kind; the metadata tells them apart. */
export function isWorkflowFailure(data: {
  kind?: string
  type?: string
  metadata?: Record<string, unknown>
}): boolean {
  return (
    (data.kind || data.type) === "workflow_needs_you" &&
    data.metadata?.status === "failed"
  )
}

export function fileSuggestionTargetFromNotification(data: {
  kind?: string
  type?: string
  kgId?: string
}): { kgID: string } | undefined {
  const kind = data.kind || data.type
  return kind === "folder_merge_suggested"
    ? { kgID: typeof data.kgId === "string" ? data.kgId : "" }
    : undefined
}

/**
 * A store signal plus a plain mirror of its latest write.
 *
 * Toasts reach this store from mutation callbacks, which solid-query v6 runs
 * inside a Solid action. An action holds its writes until it settles and
 * refuses `flush()` (FLUSH_IN_ACTION), so the store cannot flush to read back
 * what it just wrote. Its own bookkeeping reads the mirror; memos and JSX read
 * the signal and see the write whenever Solid commits it.
 */
function storeSignal<T>(initial: Exclude<T, Function>) {
  let latest: T = initial
  const [read, write] = createSignal<T>(initial)
  const set = (next: T | ((current: T) => T)): void => {
    const value =
      typeof next === "function" ? (next as (current: T) => T)(latest) : next
    if (value === latest) return
    latest = value
    write(() => value)
  }
  return [read, set, () => latest] as const
}

const [entries, setEntries, latestEntries] = storeSignal<
  ReadonlyMap<string, Notification>
>(new Map())
const [seenIds, setSeenIds, latestSeenIds] = storeSignal<ReadonlySet<string>>(
  new Set()
)
const [popoverOpen, setPopoverOpen] = createSignal(false)
/** Unread server rows older than the pages this client has loaded. */
const [olderUnread, setOlderUnread, latestOlderUnread] = storeSignal<number>(0)
/** When Mark all read last cleared `olderUnread`. */
let olderUnreadClearedAt = 0
const [peekQueue, setPeekQueue, latestPeekQueue] = storeSignal<
  readonly string[]
>([])
type PendingNotificationAction = { id: string; actionId: string }
const [pendingActions, setPendingActions, latestPendingActions] = storeSignal<
  ReadonlySet<PendingNotificationAction>
>(new Set())
const runtimes = new Map<string, NotificationRuntime>()
const presentationIds = new Map<string, string>()
const suppressedPeeks = new Set<string>()
/**
 * When each server-backed row reached this client outside a list fetch: a
 * realtime frame, or an error this client filed and promoted to its server id.
 * A list REQUESTED before that moment cannot contain the row, so a wholesale
 * replace from it must not delete the row and its toast mid-read (DITTO-3823:
 * "Couldn't open that chat" vanished as the inbox refreshed). A list
 * requested afterwards is authoritative either way.
 */
const serverArrivals = new Map<string, number>()
const scopeCleanups = new Set<() => void>()
let peekTimeout: ReturnType<typeof setTimeout> | undefined
let peekPaused = false
let peekStartedAt = 0
let peekRemaining = 0
let scopeRevision = 0

export const notificationPeekQueue = peekQueue
export const notificationPeek = createMemo(() => {
  const id = peekQueue()[0]
  return id ? entries().get(id) : undefined
})

/** A durable server id must not replace the mounted local feedback section. */
export function getNotificationPresentationId(id: string): string {
  return presentationIds.get(id) ?? id
}

export function getNotification(id: string): Notification | undefined {
  return latestEntries().get(id)
}

/** Service housekeeping includes transient receipts; history UI uses
 * notificationList instead. */
export function getNotificationIds(): string[] {
  return [...latestEntries().keys()]
}

export function getNotificationScopeRevision(): number {
  return scopeRevision
}

/** Register module-local delivery state which must never cross accounts. */
export function onNotificationScopeReset(cleanup: () => void): () => void {
  scopeCleanups.add(cleanup)
  return () => scopeCleanups.delete(cleanup)
}

export function setNotificationRuntime(
  id: string,
  runtime: NotificationRuntime
): void {
  runtimes.set(id, runtime)
}

export function getNotificationContent(
  id: string
): NotificationRuntime["content"] {
  return runtimes.get(id)?.content
}

export function isNotificationActionPending(
  id: string,
  actionId: string
): boolean {
  return [...pendingActions()].some(
    (operation) => operation.id === id && operation.actionId === actionId
  )
}

export function isNotificationPending(id: string): boolean {
  return [...pendingActions()].some((operation) => operation.id === id)
}

function hasPendingAction(id: string): boolean {
  return [...latestPendingActions()].some((operation) => operation.id === id)
}

async function executeNotificationAction(
  id: string,
  actionId: string,
  action: (event: MouseEvent) => unknown,
  event?: MouseEvent,
  expectedRuntime?: NotificationRuntime
): Promise<void> {
  if (!latestEntries().has(id) || hasPendingAction(id)) return
  const revision = scopeRevision
  const operation = { id, actionId }
  setPendingActions((current) => new Set([...current, operation]))
  if (latestPeekQueue()[0] === id) pausePeekClock()
  const click = event ?? new MouseEvent("click", { cancelable: true })
  let actionFailed = false
  try {
    const result = await action(click)
    actionFailed = result === false
    if (
      revision !== scopeRevision ||
      !latestPendingActions().has(operation) ||
      !latestEntries().has(operation.id) ||
      (expectedRuntime && runtimes.get(operation.id) !== expectedRuntime)
    )
      return
    if (result !== false && !click.defaultPrevented) {
      const currentId = operation.id
      markNotificationSeen(currentId)
      dismissNotificationPeek(currentId, "action")
    }
  } catch (error) {
    // Keep the action available for another attempt. Callers own contextual
    // error classification; an action failure must not create a report loop.
    actionFailed = true
    console.warn("[notifications] action failed", error)
  } finally {
    if (revision === scopeRevision && latestPendingActions().has(operation)) {
      const currentId = operation.id
      setPendingActions((current) => {
        const next = new Set(current)
        next.delete(operation)
        return next
      })
      if (latestPeekQueue()[0] === currentId) startPeekTimer(actionFailed)
    }
  }
}

/** Shared pending/expiry ownership for production actions such as approvals. */
export function runNotificationTask(
  id: string,
  actionId: string,
  action: (event: MouseEvent) => unknown,
  event?: MouseEvent
): Promise<void> {
  return executeNotificationAction(id, actionId, action, event)
}

export function runNotificationAction(
  id: string,
  actionId: string,
  event?: MouseEvent
): Promise<void> {
  const runtime = runtimes.get(id)
  const action = runtime?.actions?.[actionId]
  if (!action) return Promise.resolve()
  return executeNotificationAction(id, actionId, action, event, runtime)
}

function clearPeekTimer(): void {
  if (peekTimeout !== undefined) clearTimeout(peekTimeout)
  peekTimeout = undefined
}

function startPeekTimer(reset: boolean): void {
  clearPeekTimer()
  const peekId = latestPeekQueue()[0]
  const entry = peekId ? latestEntries().get(peekId) : undefined
  if (!entry) return
  if (reset) peekRemaining = entry.feedback?.duration ?? 6000
  if (
    peekPaused ||
    hasPendingAction(entry.id) ||
    !Number.isFinite(peekRemaining)
  )
    return
  peekStartedAt = Date.now()
  peekTimeout = setTimeout(
    () => dismissNotificationPeek(entry.id, "auto"),
    Math.max(0, peekRemaining)
  )
}

function pausePeekClock(): void {
  if (peekTimeout !== undefined) {
    peekRemaining = Math.max(0, peekRemaining - (Date.now() - peekStartedAt))
    clearPeekTimer()
  }
}

export function setNotificationPeekPaused(paused: boolean): void {
  if (peekPaused === paused) return
  peekPaused = paused
  if (paused) pausePeekClock()
  else startPeekTimer(false)
}

export function suppressNotificationPeek(id: string): void {
  suppressedPeeks.add(id)
  // OS-delivered notifications stay in history without another in-app reveal.
  dismissNotificationPeek(id, "action")
}

export function enqueueNotificationPeek(id: string): void {
  untrack(() => {
    if (latestEntries().has(id)) enqueueNotificationPeekImpl(id)
    else {
      // A caller can enqueue a row it is about to publish.
      const revision = scopeRevision
      queueMicrotask(() => {
        if (revision === scopeRevision) enqueueNotificationPeekImpl(id)
      })
    }
  })
}

function enqueueNotificationPeekImpl(id: string): void {
  if (
    !latestEntries().has(id) ||
    suppressedPeeks.has(id) ||
    !nativeNotificationAppIsActive()
  )
    return
  const current = latestPeekQueue()
  // Updating the row on screen resets its preview without creating another.
  if (current[0] === id) {
    startPeekTimer(true)
    return
  }
  const feedback = latestEntries().get(id)?.feedback
  // Required durable notices must be seen immediately. Compact receipts omit
  // a close control too, but their full reading time begins in FIFO order.
  if (feedback?.retention === "history" && feedback.dismissible === false) {
    setPeekQueue([id, ...current.filter((queuedId) => queuedId !== id)])
    startPeekTimer(true)
    return
  }
  if (current.includes(id)) return
  setPeekQueue([...current, id])
  if (current.length === 0) startPeekTimer(true)
}

export function dismissNotificationPeek(
  id = latestPeekQueue()[0],
  reason: "manual" | "auto" | "action" = "manual"
): void {
  if (!id) return
  if (reason !== "action" && hasPendingAction(id)) return
  const wasActive = latestPeekQueue()[0] === id
  const entry = latestEntries().get(id)
  const runtime = runtimes.get(id)
  setPeekQueue((queue) => queue.filter((queuedId) => queuedId !== id))
  if (reason === "auto") runtime?.onAutoClose?.()
  else if (reason === "manual") runtime?.onDismiss?.()
  // An unfinished operation or an actionable notice remains in the drawer.
  if (
    entry?.feedback?.retention === "transient" &&
    entry.feedback.status !== "loading"
  ) {
    removeNotification(id)
  }
  if (wasActive) startPeekTimer(true)
}

/** Preserve a local error's actions and preview when its durable id arrives. */
export function replaceNotificationIdentity(
  oldId: string,
  next: Notification
): void {
  if (oldId === next.id) {
    upsertNotification(next)
    return
  }
  const previous = latestEntries().get(oldId)
  const runtime = runtimes.get(oldId)
  if (next.serverId) serverArrivals.set(next.id, Date.now())
  pausePeekClock()
  presentationIds.set(next.id, presentationIds.get(oldId) ?? oldId)
  presentationIds.delete(oldId)
  for (const operation of latestPendingActions()) {
    if (operation.id === oldId) operation.id = next.id
  }
  if (runtime) {
    runtimes.set(next.id, runtime)
    runtimes.delete(oldId)
  }
  {
    setPendingActions((current) => new Set(current))
    setEntries((current) => {
      const changed = new Map(current)
      changed.delete(oldId)
      changed.set(next.id, {
        ...next,
        feedback: previous?.feedback ?? next.feedback,
      })
      return changed
    })
    setPeekQueue((queue) => [
      ...new Set(queue.map((id) => (id === oldId ? next.id : id))),
    ])
    if (latestSeenIds().has(oldId))
      setSeenIds((current) => new Set([...current, next.id]))
  }
  persistLocalHistory()
  startPeekTimer(false)
}

function resetLocalFeedback(): void {
  scopeRevision += 1
  clearPeekTimer()
  peekPaused = false
  peekRemaining = 0
  runtimes.clear()
  presentationIds.clear()
  suppressedPeeks.clear()
  serverArrivals.clear()
  setPeekQueue([])
  setPendingActions(new Set<PendingNotificationAction>())
  for (const cleanup of scopeCleanups) cleanup()
}

/**
 * Pushes durable read-state to the server. Installed by the inbox hook rather
 * than imported here: this module is a plain store with no network of its own,
 * and its unit tests must not need a fetch mock.
 */
type ReadSync = (
  serverIds: string[],
  /** Also read the rows past the loaded pages, which have no id here. */
  options?: { everything: true }
) => void
let readSync: ReadSync | null = null

export function setNotificationReadSync(sync: ReadSync | null): void {
  readSync = sync
}

let seenScope = ""
// The account left this device while its list was still loaded. Nothing more is
// stored for it until the list is bound again.
let scopeForgotten = false
onAccountStorageForgotten((uid) => {
  if (uid === seenScope) scopeForgotten = true
})

const seenStorageKey = (scope: string): string =>
  `ditto:v2-notifications-seen:${encodeURIComponent(scope)}`

const historyStorageKey = (scope: string): string =>
  `ditto:v2-notifications-history:${encodeURIComponent(scope)}`

function persistLocalHistory(): void {
  if (!seenScope || scopeForgotten || typeof localStorage === "undefined")
    return
  try {
    const rows = [...latestEntries().values()]
      .filter(
        (entry) =>
          !entry.serverId &&
          entry.feedback?.retention === "history" &&
          // Pending updates belong to the live worker/build, not history.
          // A waiting worker announces itself again after a reload.
          entry.action !== "apply_update"
      )
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 100)
      // Callback actions and rendered JSX are deliberately session-only.
      .map((entry) => ({
        ...entry,
        feedback: { ...entry.feedback, actions: undefined },
      }))
    localStorage.setItem(historyStorageKey(seenScope), JSON.stringify(rows))
  } catch {
    // Offline/private mode still has the current session's drawer.
  }
}

function loadLocalHistory(scope: string): Map<string, Notification> {
  const result = new Map<string, Notification>()
  if (!scope || typeof localStorage === "undefined") return result
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(historyStorageKey(scope)) ?? "[]"
    )
    if (!Array.isArray(stored)) return result
    for (const value of stored.slice(0, 100)) {
      if (
        !value ||
        typeof value !== "object" ||
        typeof value.id !== "string" ||
        typeof value.title !== "string" ||
        typeof value.body !== "string" ||
        typeof value.timestamp !== "number" ||
        value.feedback?.retention !== "history"
      )
        continue
      const entry = value as Notification
      // Older clients persisted update controls, even while activating. Never
      // resurrect those as an interrupted operation with a stale Update button.
      if (entry.action === "apply_update") continue
      const interrupted = entry.feedback?.status === "loading"
      result.set(entry.id, {
        ...entry,
        title: interrupted ? "Check an earlier operation" : entry.title,
        body: interrupted
          ? `${entry.title}. Check its original screen for the current status.`
          : entry.body,
        feedback: {
          ...entry.feedback!,
          status: interrupted ? "info" : entry.feedback!.status,
          duration: Number.isFinite(entry.feedback?.duration)
            ? entry.feedback!.duration
            : 6000,
          actions: undefined,
        },
      })
    }
  } catch {
    // Treat corrupt storage as an empty local history.
  }
  return result
}

function loadSeen(scope: string): Set<string> {
  if (!scope || typeof localStorage === "undefined") return new Set()
  try {
    const raw = localStorage.getItem(seenStorageKey(scope))
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === "string"))
      : new Set()
  } catch {
    return new Set()
  }
}

function persistSeen(): void {
  if (!seenScope || scopeForgotten || typeof localStorage === "undefined")
    return
  try {
    // Cap what we persist: ancient ids belong to entries that will never be
    // derived again, so they are dead weight in the quota.
    localStorage.setItem(
      seenStorageKey(seenScope),
      JSON.stringify([...latestSeenIds()].slice(-500))
    )
  } catch {
    // Full or blocked storage must not break notifications.
  }
}

/** The signed-in uid the store is bound to; "" before an account is known. */
export function notificationScopeUserId(): string {
  return seenScope
}

/** Bind read-state to a user. Switching accounts swaps the seen set. */
export function setNotificationScope(scope: string): void {
  if (scope === seenScope && !scopeForgotten) return
  scopeForgotten = false
  {
    resetLocalFeedback()
    seenScope = scope
    setOlderUnread(0)
    setSeenIds(loadSeen(scope))
    setEntries(loadLocalHistory(scope))
    setPopoverOpen(false)
  }
}

/**
 * The thread the user is currently looking at, as `${graphId}:${sessionId}`.
 * "" = not on a conversation.
 *
 * This is the client half of the turn_completed contract. The server writes
 * that row unconditionally — it cannot tell whether you are watching, because
 * the chat broker's subscriber registry is per-replica and your WebSocket is
 * often on a different instance than the worker running your turn. The client
 * CAN tell, exactly and cheaply, so the decision lives here.
 */
export function setVisibleThread(
  graphId: string,
  sessionId: string,
  userId?: string
): void {
  setVisibleNotificationThread(graphId, sessionId, userId)
}

/**
 * True when this entry announces something the user is already watching, so it
 * should land already-read rather than lighting the bell. A question on the
 * visible authoring thread still needs an answer even if the alert is read.
 */
function isAlreadyWitnessed(entry: Notification): boolean {
  if (
    entry.serverKind !== "turn_completed" &&
    entry.serverKind !== "workflow_needs_you"
  )
    return false
  return isVisibleNotificationThread(entry.threadKey)
}

export function upsertNotification(entry: Notification): void {
  untrack(() => upsertNotificationImpl(entry))
}

function upsertNotificationImpl(entry: Notification): void {
  const previous = latestEntries().get(entry.id)
  if (!entry.feedback && previous?.feedback && runtimes.has(entry.id)) {
    entry = { ...entry, feedback: previous.feedback }
  }
  const shouldPresent =
    !entry.read &&
    !entry.done &&
    !isAlreadyWitnessed(entry) &&
    (!previous ||
      previous.title !== entry.title ||
      previous.body !== entry.body ||
      previous.feedback?.status !== entry.feedback?.status)
  // A row that reached us outside a list fetch; see serverArrivals.
  if (entry.serverId && !previous) serverArrivals.set(entry.id, Date.now())
  // Arriving for the thread on screen: record it (so it is still in the
  // history) but never as unread. The read is pushed to the server too, so the
  // badge doesn't light up on the user's other devices either.
  if (isAlreadyWitnessed(entry)) {
    setEntries((current) => {
      const next = new Map(current)
      next.set(entry.id, entry)
      return next
    })
    setSeenIds((seen) => {
      if (seen.has(entry.id)) return seen
      const nextSeen = new Set<string>(seen)
      nextSeen.add(entry.id)
      return nextSeen
    })
    persistSeen()
    if (entry.serverId && !entry.read) readSync?.([entry.serverId])
    return
  }
  const existing = latestEntries().get(entry.id)
  if (existing && JSON.stringify(existing) === JSON.stringify(entry)) return
  // A meaningful update makes the entry new again.
  if (
    existing &&
    (existing.title !== entry.title ||
      existing.body !== entry.body ||
      existing.done !== entry.done ||
      existing.feedback?.status !== entry.feedback?.status)
  ) {
    setSeenIds((seen) => {
      if (!seen.has(entry.id)) return seen
      const nextSeen = new Set<string>(seen)
      nextSeen.delete(entry.id)
      return nextSeen
    })
    persistSeen()
  }
  setEntries((current) => {
    const next = new Map(current)
    next.set(entry.id, entry)
    return next
  })
  persistLocalHistory()
  if (entry.groupKey && !entry.read) {
    // The newer entry replaces the ones still waiting to be shown.
    const earlier = new Set(
      [...latestEntries().values()]
        .filter(
          (old) =>
            old.id !== entry.id &&
            old.groupKey === entry.groupKey &&
            isGroupable(entry) &&
            isGroupable(old) &&
            old.timestamp <= entry.timestamp
        )
        .map((old) => old.id)
    )
    if (latestPeekQueue().some((id) => earlier.has(id))) {
      const previousPeek = latestPeekQueue()[0]
      setPeekQueue((queue) => queue.filter((id) => !earlier.has(id)))
      if (previousPeek !== latestPeekQueue()[0]) startPeekTimer(true)
    }
  }
  if (
    shouldPresent &&
    entry.presentation !== "inbox" &&
    !(entry.serverId && entry.serverKind === "error")
  )
    enqueueNotificationPeek(entry.id)
}

export function removeNotification(
  id: string,
  options?: { resetReadState?: boolean }
): void {
  untrack(() => {
    removeNotificationImpl(id)
    if (options?.resetReadState && latestSeenIds().has(id)) {
      setSeenIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
      persistSeen()
    }
  })
}

/** A chat that is gone can't be answered: drop the cards it was asking with. */
export function removeChatCards(graphId: string, sessionId: string): void {
  const cards = untrack(() =>
    [...latestEntries().values()].filter(
      ({ cardUI, thread }) =>
        cardUI && thread?.graphId === graphId && thread.sessionId === sessionId
    )
  )
  for (const { id } of cards) removeNotification(id)
}

function removeNotificationImpl(id: string): void {
  const wasActive = latestPeekQueue()[0] === id
  runtimes.delete(id)
  presentationIds.delete(id)
  serverArrivals.delete(id)
  setPendingActions(
    (current) =>
      new Set([...current].filter((operation) => operation.id !== id))
  )
  setPeekQueue((queue) => queue.filter((queuedId) => queuedId !== id))
  setEntries((current) => {
    if (!current.has(id)) return current
    const next = new Map(current)
    next.delete(id)
    return next
  })
  persistLocalHistory()
  if (wasActive) startPeekTimer(true)
}

const newestFirst = (a: Notification, b: Notification): number =>
  b.timestamp - a.timestamp

/**
 * Whether an entry can share a row with the rest of its group. A decision that
 * is open, or that a socket frame has not settled yet, never can.
 */
const isGroupable = (entry: Notification): boolean =>
  !!entry.groupKey &&
  !!entry.serverId &&
  !needsYou(entry) &&
  !(
    entry.serverKind === "workflow_needs_you" &&
    entry.actionable === undefined &&
    !entry.done
  )

/**
 * The bell and history contain durable notifications only. Transient
 * receipts exist exclusively in the peek queue, including while visible.
 *
 * A workflow that runs every hour is one row: its newest unread run, or its
 * newest when all are read. `members` holds every loaded entry of such a row.
 */
const groupedList = createMemo(() => {
  const all = [...entries().values()]
    .filter((entry) => entry.feedback?.retention !== "transient")
    .sort(newestFirst)
  const groups = new Map<string, Notification[]>()
  for (const entry of all) {
    if (!isGroupable(entry)) continue
    const group = groups.get(entry.groupKey!)
    if (group) group.push(entry)
    else groups.set(entry.groupKey!, [entry])
  }
  const members = new Map<string, Notification[]>()
  const hidden = new Set<string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const lead =
      group.find((entry) => isNotificationUnread(entry.id)) ?? group[0]
    members.set(lead.id, group)
    for (const entry of group) if (entry !== lead) hidden.add(entry.id)
  }
  return { rows: all.filter((entry) => !hidden.has(entry.id)), members }
})

export const notificationList = createMemo<Notification[]>(
  () => groupedList().rows
)

/** Every entry a row of the list stands for, newest first. */
export function notificationMembers(entry: Notification): Notification[] {
  return groupedList().members.get(entry.id) ?? [entry]
}

/** Never infer a decision from warning severity, unread state, or a link. */
export function needsYou(entry: Notification): boolean {
  if (entry.done) return false
  if (entry.kind === "tool_approval") return !!entry.approvalId
  if (entry.kind === "gen_ui") return !!entry.cardUI
  return entry.actionable === true
}

export const needsYouList = createMemo(() =>
  notificationList().filter(needsYou)
)

/** Acknowledging an alert never discards an open decision. Socket alerts can
 * arrive before the authoritative inbox and the caller's approval queue. */
export function canDismissNotification(entry: Notification): boolean {
  return (
    !needsYou(entry) &&
    !entry.serverId?.startsWith("pending:") &&
    !(
      entry.actionable === undefined &&
      !entry.done &&
      (entry.kind === "tool_approval" ||
        entry.serverKind === "workflow_needs_you")
    ) &&
    entry.action !== "apply_update" &&
    !!(entry.serverId || entry.error || entry.feedback) &&
    entry.feedback?.dismissible !== false
  )
}

const isClearable = (entry: Notification): boolean =>
  entry.feedback?.retention !== "transient" && canDismissNotification(entry)

/** Whether Clear all has anything to remove, collapsed group rows included. */
export const hasClearableNotifications = createMemo(() =>
  [...entries().values()].some(isClearable)
)

/**
 * Take every dismissible entry out of the list and return what was removed.
 * Open decisions stay. The unread count past the loaded pages goes too: the
 * server clears those rows with these.
 */
export function removeClearableNotifications(): Notification[] {
  const cleared = [...latestEntries().values()].filter(isClearable)
  for (const entry of cleared) removeNotification(entry.id)
  setOlderUnread(0)
  olderUnreadClearedAt = Date.now()
  return cleared
}

/** Whether one entry still counts as new. Mirrors the badge's own rule. */
export function isNotificationUnread(id: string): boolean {
  const entry = entries().get(id)
  if (!entry) return false
  return (
    !seenIds().has(id) &&
    !entry.read &&
    !entry.done &&
    entry.feedback?.retention !== "transient"
  )
}

/**
 * The badge. Counts unread rows past the loaded pages too: without them,
 * dismissing an unread row pulled the next one into the page and the count
 * went back up on reload (DITTO-4110).
 */
export const unreadNotificationCount = createMemo(
  () =>
    notificationList().filter((entry) => isNotificationUnread(entry.id))
      .length + olderUnread()
)

export function markAllNotificationsSeen(): void {
  const entries = [...latestEntries().values()].filter(
    (entry) => entry.feedback?.retention !== "transient"
  )
  setSeenIds((seen) => {
    const next = new Set<string>(seen)
    for (const entry of entries) next.add(entry.id)
    return next
  })
  persistSeen()
  // Server-backed entries also get a durable read: the localStorage set alone
  // is per-browser, so without this the badge would come back on every other
  // device the user owns.
  const serverIds = entries
    .filter(
      (entry) =>
        entry.serverId && !entry.read && !entry.serverId.startsWith("pending:")
    )
    .map((entry) => entry.serverId as string)
  if (latestOlderUnread() > 0) {
    setOlderUnread(0)
    olderUnreadClearedAt = Date.now()
    readSync?.(serverIds, { everything: true })
  } else if (serverIds.length > 0) readSync?.(serverIds)
}

/** Mark ONE entry seen — the row-tap path, so opening a row clears its badge. */
export function markNotificationSeen(id: string): void {
  const entry = latestEntries().get(id)
  setSeenIds((seen) => {
    if (seen.has(id)) return seen
    const next = new Set<string>(seen)
    next.add(id)
    return next
  })
  persistSeen()
  if (entry?.serverId && !entry.read && !entry.serverId.startsWith("pending:"))
    readSync?.([entry.serverId])
}

/**
 * Replace every server-backed entry with `rows`, leaving local entries (Gen UI
 * cards) untouched. A wholesale replace rather than a merge so a dismissal or
 * a read made on another device converges on the next fetch instead of leaving
 * a ghost row behind forever.
 */
export function replaceServerNotifications(
  rows: Notification[],
  options: {
    /** When the list was requested; rows that arrived later are kept. */
    requestedAt?: number
    /** Unread rows the server has past the end of this list. */
    olderUnread?: number
  } = {}
): void {
  untrack(() => {
    // A list asked for before Mark all read still counts the rows it cleared.
    if (
      options.requestedAt === undefined ||
      options.requestedAt > olderUnreadClearedAt
    )
      setOlderUnread(options.olderUnread ?? 0)
    replaceServerNotificationsImpl(rows, options.requestedAt)
  })
}

function replaceServerNotificationsImpl(
  rows: Notification[],
  // No request time: the caller vouches the list is current.
  requestedAt = Number.POSITIVE_INFINITY
): void {
  const previousPeek = latestPeekQueue()[0]
  const listed = new Set(rows.map((row) => row.id))
  for (const [id, arrivedAt] of serverArrivals) {
    // Strictly before: a row that arrived in the same millisecond the list
    // was requested may not be in it, so wait for the next list.
    if (listed.has(id) || arrivedAt < requestedAt) serverArrivals.delete(id)
  }
  setEntries((current) => {
    const next = new Map<string, Notification>()
    for (const [id, entry] of current) {
      if (!entry.serverId || serverArrivals.has(id)) next.set(id, entry)
    }
    for (const row of rows) {
      // A fetch started before answer acceptance may still say this exact
      // question is open. A later step, even in the same run, is independent.
      const previous = current.get(row.id)
      if (
        previous?.done &&
        previous.workflowQuestion &&
        row.serverKind === "workflow_needs_you" &&
        ((!row.workflowQuestion && row.actionable === false) ||
          (row.workflowQuestion?.runId === previous.workflowQuestion.runId &&
            row.workflowQuestion.stepRunId ===
              previous.workflowQuestion.stepRunId &&
            needsYou(row)))
      ) {
        next.set(row.id, previous)
        continue
      }
      const localFeedback = runtimes.has(row.id)
        ? current.get(row.id)?.feedback
        : undefined
      next.set(
        row.id,
        localFeedback ? { ...row, feedback: localFeedback } : row
      )
    }
    return next
  })
  setPendingActions(
    (current) =>
      new Set(
        [...current].filter((operation) => latestEntries().has(operation.id))
      )
  )
  // A server dismissal removes any queued reveal and volatile action too.
  // Leaving an orphan at the front would hide later queued receipts.
  for (const id of runtimes.keys()) {
    if (!latestEntries().has(id)) runtimes.delete(id)
  }
  setPeekQueue((queue) =>
    queue.filter((id) => {
      const entry = latestEntries().get(id)
      return entry && !entry.done && entry.actionable !== false
    })
  )
  if (previousPeek !== latestPeekQueue()[0]) startPeekTimer(true)
  // Rows the server already considers read must not light up the badge. Seed
  // them into the seen set so a reload doesn't resurrect a cleared count.
  const alreadyRead = rows.filter((row) => row.read || row.done)
  if (alreadyRead.length > 0) {
    setSeenIds((seen) => {
      const next = new Set<string>(seen)
      for (const row of alreadyRead) next.add(row.id)
      return next
    })
    persistSeen()
  }
}

export const notificationsPopoverOpen = popoverOpen

export function toggleNotificationsPopover(force?: boolean): void {
  setPopoverOpen((open) => force ?? !open)
}

/**
 * Map a chat-socket event into the feed. `notification` is the generic
 * envelope future backend producers publish; `agent.job` already flows today
 * and needs no backend change at all.
 */
export function ingestSocketNotification(
  event: {
    type: string
    id?: string
    eventID?: string
    graphID?: string
    threadID?: string
    agentID?: string
    status?: string
    data?: unknown
    createdAt?: string | Date
  },
  taskScope?: { userId: string }
): void {
  const at = event.createdAt ? new Date(event.createdAt).getTime() : Date.now()
  if (event.type === "notification") {
    const data = (notificationEventData(event) ?? {}) as {
      notificationId?: string
      kind?: string
      type?: string
      title?: string
      body?: string
      href?: string
      severity?: string
      // The server's JSON tag is `refId`; `refID` was the client's original
      // spelling and never matched, so an alert with no notificationId fell
      // through to keying on its TITLE and two same-title alerts collapsed
      // into one row. Read both: the durable inbox always sends
      // notificationId, but workflow alerts identify themselves by ref.
      refId?: string
      refID?: string
      agentId?: string
      kgId?: string
      resourceType?: string
      resourceId?: string
      groupKey?: string
      quiet?: boolean
      metadata?: Record<string, unknown>
    }
    if (!data.title) return
    // The durable inbox always sends a notificationId; it is the id the
    // read/dismiss endpoints take. Only fall back to the frame's own id for
    // legacy producers (workflow alerts) that carry no row.
    const serverId = data.notificationId ?? ""
    const serverKind = data.kind || data.type || "system"
    // A redelivery must never overwrite the inbox's authoritative step,
    // resolution, or validated chat destination with an older socket payload.
    if (
      serverId &&
      serverKind === "workflow_needs_you" &&
      getNotification(`srv:${serverId}`)
    )
      return
    const graphId = notificationGraphId(data.kgId ?? "", taskScope?.userId)
    const workflowFailed = isWorkflowFailure(data)
    // As the server does: a quiet run never hides a result that popped up and
    // was not read yet.
    const behindUnread =
      !!data.quiet &&
      serverKind === "workflow_run_finished" &&
      [...latestEntries().values()].some(
        (other) =>
          !!data.groupKey &&
          other.groupKey === data.groupKey &&
          other.serverKind === serverKind &&
          other.presentation !== "inbox" &&
          !other.read &&
          !latestSeenIds().has(other.id)
      )
    upsertNotification({
      id: `srv:${serverId || data.refId || data.refID || event.eventID || event.id || data.title}`,
      kind: kindFromServerKind(serverKind),
      serverKind,
      serverId: serverId || undefined,
      title: data.title,
      body: data.body ?? "",
      href:
        workflowCompletionHref(data) ??
        (safeNotificationHref(data.href) || undefined),
      taskTarget:
        taskScope?.userId &&
        data.resourceType === "agent_job" &&
        data.resourceId &&
        typeof data.kgId === "string"
          ? {
              jobId: data.resourceId,
              userId: taskScope.userId,
              kgID: data.kgId,
            }
          : undefined,
      fileSuggestionTarget: fileSuggestionTargetFromNotification(data),
      groupKey: data.groupKey || undefined,
      workflowFailed: workflowFailed || undefined,
      // A failure waits for nobody, so there is no decision to look up.
      actionable: workflowFailed ? false : undefined,
      // The person asked not to be interrupted for this one.
      presentation: data.quiet ? "inbox" : undefined,
      read: behindUnread || undefined,
      severity:
        data.severity === "warning" || data.severity === "critical"
          ? data.severity
          : "info",
      threadKey:
        data.agentId || data.kgId
          ? `${graphId}:${data.agentId ?? ""}`
          : undefined,
      thread:
        serverKind === "turn_completed" && data.agentId
          ? { graphId, sessionId: data.agentId }
          : undefined,
      // An error filed from another device (or this one: the frame and the
      // report's response land on the same `srv:` id) carries its facts in
      // metadata, so the row opens the same detail everywhere.
      error:
        serverKind === "error"
          ? errorDetailFromMetadata(data.metadata, data.resourceId)
          : undefined,
      keyCredit: keyCreditFromMetadata(serverKind, data.metadata),
      timestamp: at,
    })
    return
  }
  if (event.type === "agent.job") {
    const data = (event.data ?? {}) as {
      id?: string
      title?: string
      name?: string
      status?: string
      kgId?: string
      workflowId?: string | null
      workflowSource?: object | null
    }
    const jobID = data.id || event.id
    if (!jobID) return
    // One item of a workflow's Parallel step. The workflow sends the notice.
    if (data.workflowId && data.workflowSource) return
    const status = data.status ?? ""
    upsertNotification({
      id: `job:${jobID}`,
      kind: "agent_job",
      title: data.title || data.name || "Agent task",
      body: status ? `Task ${status}` : "Task updated",
      timestamp: at,
      done: status === "completed" || status === "failed" ? false : undefined,
      href: "/agents",
      taskTarget:
        taskScope?.userId && typeof data.kgId === "string"
          ? {
              jobId: jobID,
              userId: taskScope.userId,
              kgID: data.kgId,
            }
          : undefined,
    })
  }
}

/** Test-only reset. */
export function resetNotificationsForTest(): void {
  resetLocalFeedback()
  seenScope = ""
  setVisibleNotificationThread("", "")
  readSync = null
  setEntries(new Map())
  setSeenIds(new Set<string>())
  setOlderUnread(0)
  olderUnreadClearedAt = 0
  setPopoverOpen(false)
}
