import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  type FileNotification,
  markAllRead,
  markNotificationRead,
  NotificationSchema,
  UnreadCountSchema,
} from "@/api/notifications"
import { requestArtifactViewer } from "@/hooks/useArtifactViewer"
import { requestFiles, requestFriends } from "@/hooks/useHomeScreen"
import { setFilesSurfaceWorkspaceId } from "@/hooks/useFilesSurfaceSelection"
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { isNativeIOSPlatform } from "@/lib/platform"
import { queryClient } from "@/lib/queryClient"
import { requestV2FilePreview } from "@/lib/v2FilePreview"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Unread-count query key. `useDittoQuery` appends the signed-in uid as a
 * trailing segment, so cache reads/writes below use PREFIX matching
 * (`invalidateQueries` / `setQueriesData`) — the module-level helpers here run
 * outside a component and don't have the uid handy.
 */
export const notificationsUnreadCountKey = [
  "notifications",
  "unread-count",
] as const

// ---------------------------------------------------------------------------
// Notification list store (module-level signal — mirrors the useHomeScreen /
// useFilesSurfaceSelection module-signal pattern). Fed by realtime frames and
// available to any component without re-fetching.
// ---------------------------------------------------------------------------

const [fileNotifications, setFileNotifications] = createSignal<
  FileNotification[]
>([])
const seenWorkflowAlertIDs = new Set<string>()

export { fileNotifications }

/** Optimistically nudge the cached unread count (prefix match, uid-agnostic). */
function bumpUnreadCount(delta: number) {
  queryClient.setQueriesData<{ count: number }>(
    { queryKey: notificationsUnreadCountKey },
    (old) => ({ count: Math.max(0, (old?.count ?? 0) + delta) })
  )
}

/** Reconcile the badge with the server (authoritative) after an optimistic bump. */
function refreshUnreadCount() {
  void queryClient.invalidateQueries({ queryKey: notificationsUnreadCountKey })
}

/**
 * Navigate to the Files surface and open the exact shared artifact, then mark
 * the notification read. Used by the toast action and the badge click-through.
 *
 * We reuse the existing open-an-artifact-by-id path (`requestArtifactViewer`,
 * the same one the chat/right-sidebar "View file" links use): the
 * ArtifactsWorkspace inside the Files surface reads that request and selects +
 * previews the artifact by id — it does NOT depend on the artifact being in the
 * current workspace's list, so it works even though the payload's `agentId` is
 * the SHARER's session id (which the recipient has no matching session for, so
 * a workspace-list match alone would fail).
 *
 * `agentId` from the payload is the artifact's owning agent/session id (backend
 * `art.AgentID`); we pass it to both the workspace switch (best-effort list
 * scope) and the viewer request (used as the read scope for the artifact fetch).
 */
export function openFileNotification(notification: FileNotification) {
  const agentId = notification.agentId || null
  // Switch to the Files surface. `requestFiles` applies the workspace via
  // FilesSurface's onMount on a fresh entry; when we're already on Files that
  // onMount won't refire, so also set the workspace signal directly (this is
  // what the in-surface `switchFilesWorkspace` writes to).
  requestFiles({ workspaceId: agentId })
  setFilesSurfaceWorkspaceId(agentId)
  // Deep-link the specific artifact by id (opens it in the V2 previewer). The
  // sharer's agentId is the artifact's read scope, not a session the recipient
  // has, so this must not depend on the file being in the current listing.
  requestArtifactViewer(notification.artifactId || null, agentId)
  const artifactId = notification.artifactId?.trim()
  if (artifactId) requestV2FilePreview(artifactId, agentId)
  void markFileNotificationRead(notification.notificationId)
}

/** Mark one notification read: optimistic (store + count), then POST + reconcile. */
export async function markFileNotificationRead(id: string) {
  const wasUnread = fileNotifications().some(
    (n) => n.notificationId === id && !n.read
  )
  setFileNotifications((prev) =>
    prev.map((n) => (n.notificationId === id ? { ...n, read: true } : n))
  )
  if (wasUnread) bumpUnreadCount(-1)
  try {
    await markNotificationRead(id)
  } catch (error) {
    console.error("Failed to mark notification read:", error)
  } finally {
    refreshUnreadCount()
  }
}

/** Mark every notification read (badge → 0). */
export async function markAllFileNotificationsRead() {
  setFileNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  queryClient.setQueriesData<{ count: number }>(
    { queryKey: notificationsUnreadCountKey },
    () => ({ count: 0 })
  )
  try {
    await markAllRead()
  } catch (error) {
    console.error("Failed to mark all notifications read:", error)
  } finally {
    refreshUnreadCount()
  }
}

/**
 * Publish one validated notification from either realtime or native push.
 * The notification id deduplicates a foreground FCM delivery against the same
 * websocket frame before the badge or visible alert is updated twice.
 */
export function handleIncomingNotification(
  notification: FileNotification
): boolean {
  // Workflow alerts are self-scoped operational notices, not shared files.
  // Toast them immediately but keep them out of the Files store/unread badge;
  // the backend separately saves a durable copy in the user's main chat.
  if (notification.type === "workflow_alert") {
    if (seenWorkflowAlertIDs.has(notification.notificationId)) return false
    seenWorkflowAlertIDs.add(notification.notificationId)
    const show =
      notification.severity === "critical" ? toast.error : toast.warning
    show(notification.title || "Workflow alert", {
      description: notification.body,
      duration: 15_000,
    })
    return true
  }
  // De-dupe: the `user:<uid>` topic replays frames on reconnect/resync, so the
  // same notification can be redelivered. Track whether THIS frame is new inside
  // the store updater (Solid runs the updater synchronously, so `isNew` is set
  // before we read it below). A replayed frame must NOT re-bump the count or
  // re-fire a stale toast — only the list de-dupe should run.
  let isNew = false
  setFileNotifications((prev) => {
    if (prev.some((n) => n.notificationId === notification.notificationId)) {
      return prev
    }
    isNew = true
    return [notification, ...prev]
  })
  if (!isNew) return false

  if (notification.type === "file_shared") {
    bumpUnreadCount(1)
    refreshUnreadCount()
    const actor = notification.actorName || "Someone"
    const title = notification.title || "a file"
    const useLiquidAlert =
      isNativeIOSPlatform() && liquidActivityIslandAlertsEnabled()
    if (useLiquidAlert) {
      enqueueActivityIslandNotification({
        id: notification.notificationId,
        kind: notification.type,
        eyebrow: "Files",
        title: `${actor} shared a file`,
        body: title,
        actionLabel: "View file",
        onAction: () => openFileNotification(notification),
      })
    } else {
      toast(`📎 ${actor} shared "${title}" with you`, {
        action: {
          label: "View",
          onClick: () => openFileNotification(notification),
        },
        duration: 10_000,
      })
    }
  } else if (notification.type === "friend_request") {
    const actor = notification.actorName || "Someone"
    const title = notification.title || "Friend request"
    const body = notification.body || `${actor} wants to be friends.`
    const useLiquidAlert =
      isNativeIOSPlatform() && liquidActivityIslandAlertsEnabled()
    if (useLiquidAlert) {
      enqueueActivityIslandNotification({
        id: notification.notificationId,
        kind: notification.type,
        eyebrow: "Friends",
        title,
        body,
        actionLabel: "Open friends",
        onAction: requestFriends,
      })
    } else {
      toast(title, {
        id: notification.notificationId,
        description: body,
        action: {
          label: "Open",
          onClick: requestFriends,
        },
        duration: 10_000,
      })
    }
  }
  return true
}

export function handleNotificationEvent(event: ChatSocketEvent) {
  const parsed = NotificationSchema.safeParse(event.data)
  if (!parsed.success) {
    if (import.meta.env.DEV) {
      console.warn("[notifications] Dropped malformed notification", event.data)
    }
    return
  }
  handleIncomingNotification(parsed.data)
}

/**
 * Live unread-notification count for the RED Files badge. Mirrors
 * `useRunningJobCount`: a lightweight query the sidebar/tab consume. The
 * realtime handler above patches this same cache so the badge updates the
 * instant a frame arrives, and the poll/invalidate reconciles with the server.
 */
export function useNotifications() {
  const query = useDittoQuery({
    queryKey: [...notificationsUnreadCountKey],
    url: () => "/api/v5/notifications/unread-count",
    schema: UnreadCountSchema,
    fallback: { count: 0 },
    staleTime: 30_000,
  })

  const fileNotificationsUnreadCount = () =>
    query.isPending ? 0 : (query.data?.count ?? 0)

  return {
    fileNotificationsUnreadCount,
    fileNotifications,
    markFileNotificationRead,
    markAllFileNotificationsRead,
    openFileNotification,
  }
}
