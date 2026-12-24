import { type Accessor, createEffect, onCleanup } from "solid-js"
import { isNativePlatform } from "@/lib/platform"

// Presence is read only at event time, not by rendering. Keep it synchronous
// so a socket event in the same turn as a scope change sees the new presence.
let visibleThread = ""
// The same conversation under the graph id the server stamps on it, when that
// differs from the client's (see notificationGraphId). "" when there is none.
let visibleThreadAlias = ""
let visibleThreadOwner: symbol | undefined
// The first native mount starts foregrounded; cleanup and remount use the
// controller's authoritative Capacitor lifecycle state.
let nativeAppActive = true

/**
 * The client's graph id for a graph id the server put on a notification.
 *
 * The client names Personal Main "", but the backend stamps a turn on it with
 * the owner's canonical id, `user_memories_<uid>` (`kgauth.GraphKgID`, since
 * the private-account encryption rollout). Compared raw, a reply on the Main
 * conversation you are reading never matched what ChatFeed published and was
 * peeked anyway, and its row could not open the conversation (DITTO-2156).
 * Only the signed-in user's own main graph is Personal Main: another user's
 * `user_memories_*` is a shared graph and keeps its id.
 */
export function notificationGraphId(
  graphId: string,
  userId: string | undefined
): string {
  return userId && graphId === `user_memories_${userId}` ? "" : graphId
}

function publish(
  graphId: string | undefined,
  sessionId: string,
  userId: string | undefined
): void {
  if (graphId === undefined || !sessionId) {
    visibleThread = ""
    visibleThreadAlias = ""
    return
  }
  visibleThread = `${graphId}:${sessionId}`
  visibleThreadAlias =
    graphId === "" && userId ? `user_memories_${userId}:${sessionId}` : ""
}

export function setVisibleNotificationThread(
  graphId: string | undefined,
  sessionId: string,
  userId?: string
): void {
  visibleThreadOwner = undefined
  publish(graphId, sessionId, userId)
}

/** The ChatFeed binding: unresolved graph scope is NOT Personal Main ("").
 * Cleanup belongs to the mounted feed, so a departing owner cannot clear a
 * replacement feed that has already published its presence.
 */
export function useChatNotificationPresence(
  scope: Accessor<{
    graphId: string | undefined
    sessionId: string
    /** The signed-in user, whose main graph the server names by uid. */
    userId: string | undefined
    surface: string
    cardsOpen: boolean
    transcriptVisible: boolean
  }>
): void {
  const owner = Symbol("chat-notification-presence")
  createEffect(scope, (current) => {
    visibleThreadOwner = owner
    const onScreen =
      current.surface === "chat" &&
      !current.cardsOpen &&
      current.transcriptVisible
    publish(
      onScreen ? current.graphId : undefined,
      current.sessionId,
      current.userId
    )
  })
  onCleanup(() => {
    if (visibleThreadOwner !== owner) return
    visibleThreadOwner = undefined
    publish(undefined, "", undefined)
  })
}

export function setNotificationAppActive(active: boolean): void {
  nativeAppActive = active
}

export function nativeNotificationAppIsActive(): boolean {
  return !isNativePlatform() || nativeAppActive
}

/** Event-time presence shared by inbox, socket and foreground native delivery.
 * A selected thread is not necessarily on screen: ChatFeed clears this scope
 * while another surface covers it and when it unmounts.
 */
export function isVisibleNotificationThread(
  threadKey: string | undefined
): boolean {
  return Boolean(
    threadKey &&
    (visibleThread === threadKey || visibleThreadAlias === threadKey) &&
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    nativeNotificationAppIsActive()
  )
}

export function isViewedTurnCompletion(
  kind: string,
  graphId: string,
  sessionId: string
): boolean {
  return (
    (kind === "turn_completed" || kind === "workflow_needs_you") &&
    !!sessionId &&
    isVisibleNotificationThread(`${graphId}:${sessionId}`)
  )
}
