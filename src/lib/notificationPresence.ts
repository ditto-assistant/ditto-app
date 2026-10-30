import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { isNativePlatform } from "@/lib/platform"

const [visibleThread, setVisibleThread] = createSignal("")
const [visibleExplicitMainThread, setVisibleExplicitMainThread] =
  createSignal("")
let visibleThreadOwner: symbol | undefined
// The first native mount starts foregrounded; cleanup and remount use the
// controller's authoritative Capacitor lifecycle state.
let nativeAppActive = true

/** Only the signed-in user's own explicit main graph has the empty alias. */
export function notificationGraphForUser(
  graphId: string,
  userId: string
): string {
  return userId && graphId === `user_memories_${userId}` ? "" : graphId
}

export function setVisibleNotificationThread(
  graphId: string | undefined,
  sessionId: string
): void {
  visibleThreadOwner = undefined
  setVisibleExplicitMainThread("")
  setVisibleThread(
    graphId !== undefined && sessionId ? `${graphId}:${sessionId}` : ""
  )
}

/** The ChatFeed binding: unresolved graph scope is NOT Personal Main ("").
 * Cleanup belongs to the mounted feed, so a departing owner cannot clear a
 * replacement feed that has already published its presence.
 */
export function useChatNotificationPresence(
  scope: Accessor<{
    userId: string
    graphId: string | undefined
    sessionId: string
    surface: string
    cardsOpen: boolean
    transcriptVisible: boolean
  }>
): void {
  const owner = Symbol("chat-notification-presence")
  createEffect(() => {
    const current = scope()
    visibleThreadOwner = owner
    setVisibleThread(
      current.graphId !== undefined &&
        current.sessionId &&
        current.surface === "chat" &&
        !current.cardsOpen &&
        current.transcriptVisible
        ? `${current.graphId}:${current.sessionId}`
        : ""
    )
    setVisibleExplicitMainThread(
      current.graphId === "" &&
        current.userId &&
        current.sessionId &&
        current.surface === "chat" &&
        !current.cardsOpen &&
        current.transcriptVisible
        ? `user_memories_${current.userId}:${current.sessionId}`
        : ""
    )
  })
  onCleanup(() => {
    if (visibleThreadOwner !== owner) return
    visibleThreadOwner = undefined
    setVisibleThread("")
    setVisibleExplicitMainThread("")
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
    (visibleThread() === threadKey ||
      visibleExplicitMainThread() === threadKey) &&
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
    kind === "turn_completed" &&
    !!sessionId &&
    isVisibleNotificationThread(`${graphId}:${sessionId}`)
  )
}
