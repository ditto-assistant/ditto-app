import {
  type ErrorReport,
  type InboxRow,
  reportErrorNotification,
} from "@/api/notifications"
import {
  enqueueNotificationPeek,
  getNotification,
  getNotificationScopeRevision,
  type Notification,
  type NotificationRuntime,
  onNotificationScopeReset,
  removeNotification,
  replaceNotificationIdentity,
  setNotificationRuntime,
  upsertNotification,
} from "@/components/notifications/notificationList"
import type { UserErrorAction, UserFacingError } from "./userFacingError"

/**
 * The drawer copy of an error toast.
 *
 * A toast is the "little push notification": it shows where the error
 * happened and is gone in seconds. Every error `notifyError` toasts is also
 * filed here, so the person can open the notification drawer later — on this
 * device or any other — and see what went wrong, where, when, the reference,
 * and the same button the toast offered.
 *
 * What is filed is the client-safe view only: the copy the toast showed, the
 * machine code and action, where, and the reference. `technical` never reaches
 * the entry. For an error raised in the app with no backend reference, it is
 * sent once so the server can record it under the reference it mints for the
 * report (error_events, source=client) — server-side only, like the detail of
 * any backend error.
 *
 * The entry appears in the drawer at once as a local row. When the durable
 * inbox is on for this account (the `notifications` rollout; the inbox hook
 * installs the sink), it is filed with the server, and the server's row
 * replaces the local one and reaches the person's other devices over their
 * user socket. When it is off, or filing fails (offline, rate-limited), the
 * local row stays for this session.
 *
 * Filing never raises an error of its own. A failure to file is logged, never
 * toasted: reporting a failed report would loop.
 */

type ErrorInboxSink = {
  /** The store entry for a server row (the inbox hook's own mapping). */
  toEntry: (row: InboxRow) => Notification
  /** Re-fetch the durable list so an in-flight refetch cannot drop the row. */
  refresh: () => void
}

let sink: ErrorInboxSink | null = null

/** Installed by useNotificationInbox while the durable inbox is on. */
export function setErrorInboxSink(next: ErrorInboxSink | null): void {
  sink = next
}

/**
 * The same failure raised again within this window (a re-raised toast, an
 * offline storm) is one entry, not one per raise. It limits what is filed: a
 * failed press still shows its notice (see `showAgain`).
 */
const COALESCE_MS = 30_000
const MAX_DETAIL_CHARS = 2_000
const recentlyFiled = new Map<
  string,
  { at: number; retention: "transient" | "history" }
>()
// Maps coalesceKey -> live durable notification id (updated when server
// promotion re-keys the local id via replaceNotificationIdentity), so a later
// transient filing cannot duplicate or downgrade a durable row even after
// COALESCE_MS expires or when an explicit context.id was used.
const durableIdsByKey = new Map<string, string>()

function isDurableEntry(entry: Notification | undefined): boolean {
  return !!entry && entry.feedback?.retention !== "transient"
}

function hasLiveDurableEntry(key: string, localId: string): boolean {
  if (isDurableEntry(getNotification(localId))) return true
  const trackedId = durableIdsByKey.get(key)
  if (!trackedId) return false
  if (isDurableEntry(getNotification(trackedId))) return true
  durableIdsByKey.delete(key)
  return false
}

function rememberDurableId(key: string, id: string): void {
  durableIdsByKey.delete(key)
  durableIdsByKey.set(key, id)
  if (durableIdsByKey.size > 200) {
    for (const [staleKey, staleId] of durableIdsByKey) {
      if (!isDurableEntry(getNotification(staleId))) {
        durableIdsByKey.delete(staleKey)
      }
      if (durableIdsByKey.size <= 200) break
    }
    while (durableIdsByKey.size > 200) {
      const oldest = durableIdsByKey.keys().next().value
      if (oldest === undefined) break
      durableIdsByKey.delete(oldest)
    }
  }
}

function coalesceKey(
  ue: UserFacingError,
  where: string | undefined,
  occurrence?: string
): string {
  if (ue.referenceId) return `ref:${ue.referenceId}`
  return occurrence
    ? `occurrence:${occurrence}`
    : `local:${ue.title}|${ue.code ?? ""}|${where ?? ""}`
}

function shouldCoalesce(
  key: string,
  retention: "transient" | "history",
  now: number
): boolean {
  const prev = recentlyFiled.get(key)
  if (prev !== undefined && now - prev.at < COALESCE_MS) {
    // A durable filing must still upgrade an earlier transient filing for the
    // same reference, while a later transient filing must never suppress or
    // downgrade an already-filed durable entry.
    if (prev.retention === "history" || retention === "transient") return true
  }
  recentlyFiled.set(key, { at: now, retention })
  if (recentlyFiled.size > 200) {
    for (const [staleKey, entry] of recentlyFiled) {
      if (now - entry.at >= COALESCE_MS) recentlyFiled.delete(staleKey)
    }
  }
  return false
}

/** The request body: the toast's client-safe fields, nothing else. */
export function errorReportFor(
  ue: UserFacingError,
  where: string | undefined
): ErrorReport {
  const report: ErrorReport = {
    title: ue.title,
    message: ue.message,
    reportable: ue.reportable,
    retryable: ue.retryable,
  }
  if (ue.referenceId) report.ref = ue.referenceId
  if (ue.code) report.code = ue.code
  if (ue.action) report.action = ue.action
  if (where) report.where = where
  if (ue.status) report.status = ue.status
  // Only an error with no backend reference has anything the server does not
  // already hold. Its technical description goes to the server's record of
  // the reference minted for this report, and nowhere else.
  if (!ue.referenceId && ue.technical) {
    report.detail = ue.technical.slice(0, MAX_DETAIL_CHARS)
  }
  return report
}

/**
 * Show the entry already filed for this failure again, with the buttons of the
 * newest attempt: "Try again" must repeat what the person just pressed. False
 * when that entry is gone (cleared, or a transient notice that ended).
 */
function showFiledAgain(
  key: string,
  localId: string,
  context: {
    runtime?: NotificationRuntime
    actions?: { id: string; label: string; role: "primary" | "secondary" }[]
  }
): boolean {
  const trackedId = durableIdsByKey.get(key)
  const entry =
    (trackedId ? getNotification(trackedId) : undefined) ??
    getNotification(localId)
  if (!entry) return false
  if (context.runtime) setNotificationRuntime(entry.id, context.runtime)
  if (entry.feedback) {
    upsertNotification({
      ...entry,
      feedback: { ...entry.feedback, actions: context.actions },
    })
  }
  enqueueNotificationPeek(entry.id)
  return true
}

/** File one toasted error into the notification drawer. Never throws. */
export function fileErrorNotification(
  ue: UserFacingError,
  context: {
    where?: string
    id?: string
    /**
     * Names this one failure when it has no reference, so a second failure
     * with the same copy is not taken for a re-raise of the first.
     */
    occurrence?: string
    retention?: "transient" | "history"
    /**
     * A person's press failed. Show the notice even when the same failure is
     * already filed; it stays one entry.
     */
    showAgain?: boolean
    runtime?: NotificationRuntime
    actions?: { id: string; label: string; role: "primary" | "secondary" }[]
  } = {}
): void {
  try {
    const now = Date.now()
    const retention = context.retention ?? "history"
    const key = coalesceKey(ue, context.where, context.occurrence)
    const localId = context.id ? `err:${context.id}` : `err:${key}`
    const alreadyFiled =
      (retention === "transient" && hasLiveDurableEntry(key, localId)) ||
      shouldCoalesce(key, retention, now)
    if (
      alreadyFiled &&
      (!context.showAgain || showFiledAgain(key, localId, context))
    )
      return

    const revision = getNotificationScopeRevision()
    if (context.runtime) setNotificationRuntime(localId, context.runtime)
    upsertNotification({
      id: localId,
      kind: "error",
      serverKind: "error",
      title: ue.title,
      body: ue.message,
      severity: ue.reportable ? "critical" : "warning",
      timestamp: now,
      feedback: {
        status: "error",
        retention,
        duration: 8000,
        dismissible: true,
        actions: context.actions,
      },
      error: {
        ref: ue.referenceId,
        code: ue.code,
        action: ue.action,
        where: context.where,
        status: ue.status,
        reportable: ue.reportable,
        retryable: ue.retryable,
      },
    })
    // Replacing an entry with the same text does not show it by itself.
    if (context.showAgain) enqueueNotificationPeek(localId)

    if (retention === "transient") return
    rememberDurableId(key, localId)

    const durable = sink
    if (!durable) return
    void reportErrorNotification(errorReportFor(ue, context.where))
      .then((response) => {
        if (revision !== getNotificationScopeRevision()) return
        // The server's row replaces the local one either way: stored, or not
        // stored because the person muted errors (respect that here too).
        if (response.notification) {
          const serverEntry = durable.toEntry(response.notification)
          if (durableIdsByKey.get(key) === localId) {
            rememberDurableId(key, serverEntry.id)
          }
          replaceNotificationIdentity(localId, serverEntry)
          durable.refresh()
        } else {
          if (durableIdsByKey.get(key) === localId) {
            durableIdsByKey.delete(key)
          }
          removeNotification(localId)
        }
      })
      .catch((error: unknown) => {
        // Offline, rate-limited, or the server could not store it: the local
        // row stays for this session. Logged, never toasted.
        console.warn("[errorInbox] error not filed", error)
      })
  } catch (error) {
    console.warn("[errorInbox] error not filed", error)
  }
}

/**
 * Rebuild the classified error behind an entry, for its buttons and "Copy
 * details". `technical` is empty: the drawer never had it.
 */
export function userFacingErrorFromEntry(entry: Notification): UserFacingError {
  const detail = entry.error
  return {
    title: entry.title,
    message: entry.body,
    action: detail?.action as UserErrorAction | undefined,
    retryable: detail?.retryable ?? false,
    reportable: detail?.reportable ?? true,
    code: detail?.code,
    status: detail?.status,
    referenceId: detail?.ref,
    technical: "",
  }
}

/** Test-only reset. */
export function resetErrorInboxForTest(): void {
  sink = null
  recentlyFiled.clear()
  durableIdsByKey.clear()
}

onNotificationScopeReset(resetErrorInboxForTest)
