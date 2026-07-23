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
import { requestFiles } from "@/hooks/useHomeScreen"
import { setFilesSurfaceSelection } from "@/hooks/useFilesSurfaceSelection"
import { queryClient } from "@/lib/queryClient"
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
 * Navigate to the Files surface for a shared file and highlight it, then mark
 * the notification read. Used by the toast action and the badge click-through.
 * `agentId` from the payload IS the Files-surface workspace id (the artifact
 * list is scoped by agent), so requesting it opens the right workspace.
 */
export function openFileNotification(notification: FileNotification) {
  requestFiles({ workspaceId: notification.agentId || null })
  setFilesSurfaceSelection({ title: notification.title, kind: "file" })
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
 * Handle a realtime `type: "notification"` frame from the `user:<uid>` topic:
 * push it into the store, bump the unread badge instantly, and raise a toast
 * whose action opens + highlights the shared file. Called from
 * ChatSocketProvider; kept here so the socket wiring stays thin and this logic
 * is unit-testable in isolation.
 */
export function handleNotificationEvent(event: ChatSocketEvent) {
  const parsed = NotificationSchema.safeParse(event.data)
  if (!parsed.success) {
    if (import.meta.env.DEV) {
      console.warn("[notifications] Dropped malformed notification", event.data)
    }
    return
  }
  const notification = parsed.data

  // De-dupe: a resume/replay can redeliver the same frame.
  setFileNotifications((prev) => {
    if (prev.some((n) => n.notificationId === notification.notificationId)) {
      return prev
    }
    return [notification, ...prev]
  })
  bumpUnreadCount(1)
  refreshUnreadCount()

  if (notification.type === "file_shared") {
    const actor = notification.actorName || "Someone"
    const title = notification.title || "a file"
    toast(`📎 ${actor} shared "${title}" with you`, {
      action: {
        label: "View",
        onClick: () => openFileNotification(notification),
      },
      duration: 10_000,
    })
  }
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
