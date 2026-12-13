import {
  type ErrorReport,
  type InboxRow,
  reportErrorNotification,
} from "@/api/notifications"
import {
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
 * offline storm) is one entry, not one per raise.
 */
const COALESCE_MS = 30_000
const MAX_DETAIL_CHARS = 2_000
const recentlyFiled = new Map<
  string,
  { at: number; retention: "transient" | "history" }
>()

function coalesceKey(ue: UserFacingError, where: string | undefined): string {
  return ue.referenceId
    ? `ref:${ue.referenceId}`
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

/** File one toasted error into the notification drawer. Never throws. */
export function fileErrorNotification(
  ue: UserFacingError,
  context: {
    where?: string
    id?: string
    retention?: "transient" | "history"
    runtime?: NotificationRuntime
    actions?: { id: string; label: string; role: "primary" | "secondary" }[]
  } = {}
): void {
  try {
    const now = Date.now()
    const retention = context.retention ?? "history"
    const key = coalesceKey(ue, context.where)
    const localId = context.id ? `err:${context.id}` : `err:${key}`
    if (
      retention === "transient" &&
      getNotification(localId)?.feedback?.retention === "history"
    ) {
      return
    }
    if (shouldCoalesce(key, retention, now)) return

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

    if (retention === "transient") return

    const durable = sink
    if (!durable) return
    void reportErrorNotification(errorReportFor(ue, context.where))
      .then((response) => {
        if (revision !== getNotificationScopeRevision()) return
        // The server's row replaces the local one either way: stored, or not
        // stored because the person muted errors (respect that here too).
        if (response.notification) {
          replaceNotificationIdentity(
            localId,
            durable.toEntry(response.notification)
          )
          durable.refresh()
        } else {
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
}

onNotificationScopeReset(resetErrorInboxForTest)
